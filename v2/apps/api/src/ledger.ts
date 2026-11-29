import { type AmountLine, BUILTIN_DOCUMENTS, CHART, DEFAULT_ROLE_ACCOUNTS, DomainError, type EventType, EVENTS, isInventoryRole, planEntry, ROLES, type Role } from "@pi/domain";
import { inTx, type Db, type Tx } from "./db";
import { nextNumber } from "./numbering";

/**
 * Boot: make sure every account in the GAAP chart and every posting role
 * exists. Never overwrites: an admin's rename or repoint survives restarts.
 */
export async function syncChart(db: Db) {
  for (const account of CHART) {
    await db.account.upsert({
      where: { code: account.code },
      create: {
        code: account.code,
        name: account.name,
        type: account.type,
        normalSide: account.normalSide,
        isHeader: account.header ?? false,
        purpose: account.purpose,
      },
      update: {},
    });
  }
  const byCode = new Map((await db.account.findMany()).map((a) => [a.code, a]));
  for (const account of CHART) {
    if (!account.parent) continue;
    const row = byCode.get(account.code)!;
    if (row.parentId == null) await db.account.update({ where: { id: row.id }, data: { parentId: byCode.get(account.parent)!.id } });
  }
  for (const [role, code] of Object.entries(DEFAULT_ROLE_ACCOUNTS)) {
    await db.postingRule.upsert({ where: { role }, create: { role, accountId: byCode.get(code)!.id }, update: {} });
  }
  await syncTransactionMap(db);
}

/** An unset account inherits the company's role assignment until explicitly overridden. */
async function syncTransactionMap(db: Db) {
  await inTx(db, async (tx) => {
    const documents = await tx.transactionDocument.createManyAndReturn({
      data: Object.entries(BUILTIN_DOCUMENTS).map(([eventType, definition]) => ({ ...definition, eventType, builtIn: true })),
      skipDuplicates: true,
    });
    const inventoryLabel = { BILL_POSTED: "inventoryInbound", INVOICE_POSTED: "inventoryOnHand" };
    await tx.transactionMapLine.createMany({
      data: documents.flatMap(({ id, eventType }) => {
        const event = eventType as EventType;
        return Object.entries(EVENTS[event].sides)
          .filter(([role]) => event !== "INVOICE_POSTED" || role !== "inventoryOutbound")
          .map(([role, side], sortOrder) => ({
          documentId: id,
          side,
          role,
          label: role === inventoryLabel[event as keyof typeof inventoryLabel] ? "Inventory Asset" : ROLES[role as Role].label,
          sortOrder,
        }));
      }),
    });
  });
}

export type PostInput = {
  event: EventType;
  date: Date;
  sourceType: string;
  sourceId: number;
  actor: string;
  memo?: string;
  lines: AmountLine[];
};

/**
 * The one way money moves. Plans the lines (balanced, dimensions present),
 * resolves each role to the account an admin pointed it at, and writes the
 * entry. A zero entry (nothing to post) returns null rather than an empty row.
 */
export async function postEntry(tx: Tx, input: PostInput) {
  const document = await tx.transactionDocument.findUnique({ where: { eventType: input.event }, include: { lines: { include: { account: true } } } });
  const definition = BUILTIN_DOCUMENTS[input.event];
  if ((document?.class ?? definition.class) === "NON_POSTING") {
    throw new DomainError(`${document?.name ?? definition.name} is NON_POSTING and cannot create a journal entry`, 409);
  }
  if (input.lines.every((l) => l.amountCents === 0)) return null;
  const planned = planEntry(input.event, input.lines);
  const rules = await tx.postingRule.findMany({ include: { account: true } });
  const accountFor = new Map(rules.map((r) => [r.role, r.account]));
  const mapFor = new Map((document?.lines ?? []).filter((line) => line.accountId != null).map((line) => [line.role, line.account]));
  const number = await nextNumber(tx, "JE");
  return tx.journalEntry.create({
    data: {
      number,
      event: input.event,
      date: input.date,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      actor: input.actor,
      memo: input.memo,
      lines: {
        create: planned.map((line) => {
          const account = mapFor.get(line.role) ?? accountFor.get(line.role);
          if (!account || !account.isActive || account.isHeader) {
            throw new DomainError(`The ${line.role} role points at no usable account. Fix it under Settings → Transaction Map.`, 409);
          }
          if (isInventoryRole(line.role)) validateInventoryAssignment(line.role, account);
          return {
            accountId: account.id,
            role: line.role,
            side: line.side,
            amountCents: line.amountCents,
            itemId: line.itemId,
            vendorId: line.vendorId,
            customerId: line.customerId,
            poLineId: line.poLineId,
            soLineId: line.soLineId,
            memo: line.memo,
          };
        }),
      },
    },
    include: { lines: true },
  });
}

/** Undo by mirror image. The original stays; an entry can be reversed once. */
export async function reverseEntry(tx: Tx, entryId: number, actor: string, date = new Date()) {
  const original = await tx.journalEntry.findUniqueOrThrow({ where: { id: entryId }, include: { lines: true, reversedBy: true } });
  if (original.reversedBy) throw new DomainError(`${original.number} has already been reversed`, 409);
  const number = await nextNumber(tx, "JE");
  return tx.journalEntry.create({
    data: {
      number,
      event: `${original.event}_REVERSAL`,
      date,
      sourceType: original.sourceType,
      sourceId: original.sourceId,
      actor,
      memo: `Reverses ${original.number}`,
      reversesId: original.id,
      lines: {
        create: original.lines.map((l) => ({
          accountId: l.accountId,
          role: l.role,
          side: l.side === "DEBIT" ? "CREDIT" : "DEBIT",
          amountCents: l.amountCents,
          itemId: l.itemId,
          vendorId: l.vendorId,
          customerId: l.customerId,
          poLineId: l.poLineId,
          soLineId: l.soLineId,
          memo: l.memo,
        })),
      },
    },
  });
}

export function validateInventoryAssignment(role: string, account: { type: string; code: string }) {
  if (isInventoryRole(role)) {
    if (account.type !== "ASSET") throw new DomainError("Choose an asset account for inventory.", 409);
  } else if (account.code === DEFAULT_ROLE_ACCOUNTS.inventoryOnHand) {
    throw new DomainError("1200 Inventory Asset is reserved for stock postings. Pick another account.", 409);
  }
}

/** Admin repoints a role for future postings. */
export async function repointRole(tx: Tx, role: string, accountId: number, actor: string) {
  if (!Object.hasOwn(ROLES, role)) throw new DomainError(`There is no posting role called ${role}`, 404);
  const account = await tx.account.findUnique({ where: { id: accountId } });
  if (!account || !account.isActive || account.isHeader) throw new DomainError("Pick an active posting account (not a header)", 400);
  validateInventoryAssignment(role, account);
  const rule = await tx.postingRule.findUniqueOrThrow({ where: { role } });
  if (rule.accountId === accountId) return rule;
  await tx.postingRuleChange.create({ data: { ruleId: rule.id, fromAccountId: rule.accountId, toAccountId: accountId, actor } });
  return tx.postingRule.update({ where: { id: rule.id }, data: { accountId } });
}
