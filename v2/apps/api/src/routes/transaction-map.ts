import { DomainError, EVENTS, ROLES, type EventType, type Role } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../app";
import { audit } from "../audit";
import { inTx, type Tx } from "../db";
import { actorOf, idParam, parse } from "../http";

const classBody = z.enum(["POSTING", "NON_POSTING"]);
const nameBody = z.string().trim().min(1).max(160);
const lineBody = z.object({
  side: z.enum(["DEBIT", "CREDIT"]),
  role: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(160),
  accountId: z.number().int().positive().nullable(),
});
type MapLine = z.infer<typeof lineBody>;

async function validateLines(tx: Tx, lines: MapLine[], documentClass: string, eventType?: string | null) {
  if (!eventType && documentClass === "POSTING" && (
    lines.some((line) => line.accountId == null) ||
    !lines.some((line) => line.side === "DEBIT") ||
    !lines.some((line) => line.side === "CREDIT")
  )) throw new DomainError("Choose a debit and a credit account for a posting document", 400);

  const ids = [...new Set(lines.flatMap((line) => line.accountId == null ? [] : [line.accountId]))];
  const accounts = await tx.account.findMany({ where: { id: { in: ids }, isActive: true, isHeader: false } });
  if (accounts.length !== ids.length) throw new DomainError("Choose active posting accounts", 400);
  if (!eventType) return;

  const sides = EVENTS[eventType as EventType].sides as Partial<Record<Role, string>>;
  const inventoryIds = new Set((await tx.postingRule.findMany()).filter((rule) => ROLES[rule.role as Role]?.locked).map((rule) => rule.accountId));
  for (const account of accounts) if (account.code === "1200") inventoryIds.add(account.id);
  if (new Set(lines.map((line) => line.role)).size !== lines.length) throw new DomainError("Each built-in role can be assigned once", 400);
  for (const line of lines) {
    const role = line.role as Role;
    if (!Object.hasOwn(sides, role) || sides[role] !== line.side) throw new DomainError("Use the built-in document's debit and credit roles", 400);
    if (line.accountId != null && (ROLES[role].locked || inventoryIds.has(line.accountId))) {
      throw new DomainError("Inventory accounts are fixed for stock postings so the books check can reconcile them", 409);
    }
  }
}

export function registerTransactionMap(app: FastifyInstance, { db }: Deps) {
  app.get("/api/transaction-map", async () => {
    const [documents, accounts, rules] = await Promise.all([
      db.transactionDocument.findMany({ include: { lines: { include: { account: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] } }, orderBy: [{ builtIn: "desc" }, { name: "asc" }] }),
      db.account.findMany({ orderBy: { code: "asc" } }),
      db.postingRule.findMany({ include: { account: true } }),
    ]);
    const defaults = new Map(rules.map((rule) => [rule.role, rule.account]));
    return {
      accounts,
      documents: documents.map((document) => ({
        ...document,
        lines: document.lines.map((line) => ({
          ...line,
          account: line.account ?? (document.builtIn ? defaults.get(line.role) ?? null : null),
          defaultAccount: document.builtIn ? defaults.get(line.role) ?? null : null,
          locked: document.builtIn && Boolean(ROLES[line.role as Role]?.locked),
        })),
      })),
    };
  });

  app.post("/api/transaction-map", async (request, reply) => {
    const { lines, ...body } = parse(z.object({ name: nameBody, class: classBody, lines: z.array(lineBody).default([]) }), request.body);
    const document = await inTx(db, async (tx) => {
      await validateLines(tx, lines, body.class);
      const created = await tx.transactionDocument.create({
        data: { ...body, lines: { create: lines.map((line, sortOrder) => ({ ...line, sortOrder })) } },
        include: { lines: true },
      });
      await audit(tx, actorOf(request), "transactionMap.document.created", "TransactionDocument", created.id, body);
      return created;
    });
    return reply.code(201).send(document);
  });

  app.put("/api/transaction-map/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    const { lines, ...body } = parse(z.object({ name: nameBody.optional(), class: classBody.optional(), lines: z.array(lineBody).optional() }), request.body);
    return inTx(db, async (tx) => {
      const rows = await tx.$queryRaw<{ id: number }[]>`SELECT "id" FROM "TransactionDocument" WHERE "id" = ${id} FOR UPDATE`;
      if (!rows.length) throw new DomainError("That document was not found", 404);
      const existing = await tx.transactionDocument.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      if (existing.builtIn && body.name !== undefined && body.name !== existing.name) throw new DomainError("Built-in document names are fixed", 409);
      if (lines || body.class === "POSTING") await validateLines(tx, lines ?? existing.lines as MapLine[], body.class ?? existing.class, existing.eventType);
      if (lines) {
        if (existing.builtIn) {
          // Preserve all code-driven roles. An omitted override goes back to its default.
          const byRole = new Map(lines.map((line) => [line.role, line.accountId]));
          for (const line of existing.lines) {
            const accountId = byRole.get(line.role) ?? null;
            if (accountId !== line.accountId) await tx.transactionMapLine.update({ where: { id: line.id }, data: { accountId } });
          }
        } else {
          await tx.transactionMapLine.deleteMany({ where: { documentId: id } });
          await tx.transactionMapLine.createMany({ data: lines.map((line, sortOrder) => ({ ...line, documentId: id, sortOrder })) });
        }
      }
      const updated = await tx.transactionDocument.update({ where: { id }, data: body, include: { lines: true } });
      await audit(tx, actorOf(request), "transactionMap.document.updated", "TransactionDocument", id, { ...body, ...(lines ? { lines } : {}) });
      return updated;
    });
  });

  app.delete("/api/transaction-map/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    return inTx(db, async (tx) => {
      const document = await tx.transactionDocument.findUnique({ where: { id } });
      if (!document) throw new DomainError("That document was not found", 404);
      if (document.builtIn) throw new DomainError("Built-in documents cannot be deleted", 409);
      await tx.transactionDocument.delete({ where: { id } });
      await audit(tx, actorOf(request), "transactionMap.document.deleted", "TransactionDocument", id, { name: document.name });
      return { ok: true };
    });
  });
}
