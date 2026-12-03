import { DomainError } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../app";
import { inTx, type Prisma, type Tx } from "../db";
import { actorOf, parse } from "../http";

const batchBody = z.object({
  rows: z.array(z.object({
    row: z.number().int().positive(),
    id: z.number().int().optional(),
    fields: z.record(z.string(), z.unknown()),
  })).max(2_000),
  commit: z.boolean(),
  expect: z.object({ create: z.number().int().nonnegative(), update: z.number().int().nonnegative() }).optional(),
});

const vendorFields = z.object({
  name: z.string().trim().min(1, "Name is required"),
  kind: z.enum(["SUPPLIER", "CARRIER"], { message: "Kind must be SUPPLIER or CARRIER" }),
  email: z.string().trim().refine((email) => email.includes("@") && email.includes("."), "Email must contain @ and ."),
  phone: z.string().trim().nullable(),
  address: z.string().trim().nullable(),
  paymentTermsDays: z.custom<number>(
    (days) => typeof days === "number" && Number.isInteger(days) && days >= 0 && days <= 365,
    "Payment terms must be a whole number from 0 to 365",
  ),
  isActive: z.boolean(),
}).partial();

type BatchInput = z.infer<typeof batchBody>["rows"];
type Summary = { create: number; update: number; unchanged: number; error: number };
type Change = { field: string; from: string | number | boolean | null; to: string | number | boolean | null };
type ResultRow = { row: number; id?: number; name: string; status: keyof Summary; changes?: Change[]; errors?: string[] };

const nameKey = (name: string) => name.trim().toLowerCase();

async function planBatch(tx: Tx, input: BatchInput) {
  const vendors = await tx.vendor.findMany();
  const byId = new Map(vendors.map((vendor) => [vendor.id, vendor]));

  const prepared = input.map(({ row, id, fields }) => {
    const current = id === undefined ? undefined : byId.get(id);
    const parsed = vendorFields.safeParse(fields);
    const patch = parsed.success ? parsed.data : {};
    const errors = parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
    if (id !== undefined && !current) errors.push("Unknown vendor");
    if (id === undefined && fields.name === undefined) errors.push("Name is required");

    const name = typeof fields.name === "string" ? fields.name.trim() : current?.name ?? "";

    const changes: Change[] = [];
    for (const field of Object.keys(patch) as (keyof typeof patch)[]) {
      const to = patch[field];
      const from = current?.[field] ?? null;
      if (to === undefined) continue;
      if (to === from) delete patch[field];
      else changes.push({ field, from, to });
    }
    if (current && !errors.length && changes.length) byId.set(current.id, { ...current, ...patch });

    const result: ResultRow = {
      row, id, name,
      status: id === undefined ? "create" : changes.length ? "update" : "unchanged",
    };
    return { result, patch, changes, errors };
  });

  // Count names in the proposed final state so renamed and deactivated vendors release their old names.
  const owners = new Map<string, number>();
  const claimName = (name: string) => {
    const key = nameKey(name);
    owners.set(key, (owners.get(key) ?? 0) + 1);
  };
  for (const vendor of byId.values()) {
    if (vendor.isActive) claimName(vendor.name);
  }
  for (const { result, patch, errors } of prepared) {
    if (result.id === undefined && !errors.length && (patch.isActive ?? true)) claimName(result.name);
  }

  const summary: Summary = { create: 0, update: 0, unchanged: 0, error: 0 };
  for (const { result, patch, changes, errors } of prepared) {
    const final = result.id === undefined ? { name: result.name, isActive: patch.isActive ?? true } : byId.get(result.id);
    if (final?.isActive && (owners.get(nameKey(final.name)) ?? 0) > 1) errors.push(`Another vendor is named ${final.name}`);
    if (errors.length) {
      result.status = "error";
      result.errors = errors;
    } else if (changes.length) {
      result.changes = changes;
    }
    summary[result.status]++;
  }
  return { summary, rows: prepared.map(({ result }) => result), prepared };
}

export function registerVendorsBatch(app: FastifyInstance, { db }: Deps) {
  app.post("/api/vendors/batch", async (request, reply) => {
    const { rows: input, commit, expect } = parse(batchBody, request.body);
    if (!commit) {
      const { summary, rows } = await planBatch(db, input);
      return { commit: false, summary, rows };
    }
    if (!expect) throw new DomainError("Preview the batch and provide expected counts before committing", 400);

    const actor = actorOf(request);
    const { mismatch, result } = await inTx(db, async (tx) => {
      // Vendor names have no unique index. Keep vendor writes out until the plan has been applied.
      await tx.$executeRaw`LOCK TABLE "Vendor" IN SHARE ROW EXCLUSIVE MODE`;
      const { summary, rows, prepared } = await planBatch(tx, input);
      const result = { commit: false, summary, rows };
      if (summary.error) return { mismatch: false, result };
      if (summary.create !== expect.create || summary.update !== expect.update) return { mismatch: true, result };

      const events: Prisma.AuditEventCreateManyInput[] = [];
      for (const { result: row, patch, changes } of prepared) {
        if (row.status === "unchanged") continue;
        const vendor = row.id === undefined
          ? await tx.vendor.create({ data: { ...patch, name: row.name } })
          : await tx.vendor.update({ where: { id: row.id }, data: patch });
        row.id = vendor.id;
        events.push({
          actor, action: row.status === "create" ? "vendor.created" : "vendor.updated",
          subjectType: "Vendor", subjectId: vendor.id, detail: { changes },
        });
      }
      if (events.length) await tx.auditEvent.createMany({ data: events });
      return { mismatch: false, result: { ...result, commit: true } };
    }, { timeout: 120_000 });

    return mismatch ? reply.status(409).send(result) : result;
  });
}
