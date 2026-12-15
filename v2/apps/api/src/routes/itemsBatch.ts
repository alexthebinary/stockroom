import { randomUUID } from "node:crypto";
import { catalogFromCsv, catalogToCsv, DomainError } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../app";
import { audit } from "../audit";
import { enqueueProductUpdate } from "../channels/outbox";
import { currentCompanyId } from "../companies";
import { inTx, type Tx } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { actorOf, parse, sendError } from "../http";
import { catalogItemFields, planBatch, rowHash, type BatchRowInput } from "../itemGuard";
import { createItem } from "./catalog";

const MAX_EXPORT = 5_000;
const MAX_ROWS = 2_000;
const batchBody = z.object({
  commit: z.boolean(),
  csv: z.string().optional(),
  rows: z.array(z.object({
    row: z.number().int().positive(),
    id: z.unknown().optional(),
    hash: z.unknown().optional(),
    fields: z.record(z.string(), z.unknown()),
  })).max(MAX_ROWS).optional(),
  source: z.enum(["csv", "paste", "bulk", "grid"]),
  expect: z.object({ create: z.number().int().nonnegative(), update: z.number().int().nonnegative() }).optional(),
});

export function registerItemsBatch(app: FastifyInstance, { db }: Deps) {
  app.get("/api/items/catalog.csv", async (_request, reply) => {
    const company = currentCompanyId();
    const items = await db.item.findMany({
      where: { isBundle: false },
      orderBy: { id: "asc" },
      take: MAX_EXPORT + 1,
    });
    if (items.length > MAX_EXPORT) return sendError(reply, 413, "Catalog exports are limited to 5,000 items");
    const ids = items.map(({ id }) => id);
    const [vendors, balances, pools] = await Promise.all([
      db.vendor.findMany({ select: { id: true, name: true } }),
      db.stockBalance.groupBy({ by: ["itemId"], where: { itemId: { in: ids } }, _sum: { onHand: true } }),
      db.costPool.findMany({ where: { itemId: { in: ids }, qty: { gt: 0 } } }),
    ]);
    const vendorNames = new Map(vendors.map(({ id, name }) => [id, name]));
    const onHand = new Map(balances.map(({ itemId, _sum }) => [itemId, _sum.onHand]));
    const avgCost = new Map(pools.map(({ itemId, valueCents, qty }) => [itemId, (valueCents / qty / 100).toFixed(2)]));
    const csv = catalogToCsv(items.map((item) => ({
      ...catalogItemFields(item, vendorNames),
      id: item.id,
      avg_cost: avgCost.get(item.id),
      on_hand: onHand.get(item.id) ?? 0,
      row_hash: rowHash(item),
      company,
    })));
    const date = new Date().toISOString().slice(0, 10);
    return reply.type("text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="catalog-${company}-${date}.csv"`)
      .send(csv);
  });

  app.post("/api/items/batch", async (request, reply) => {
    const body = parse(batchBody, request.body);
    if ((body.csv !== undefined) === (body.rows !== undefined)) {
      throw new DomainError("Send either csv or rows", 400);
    }
    if (body.commit && !body.expect) throw new DomainError("Preview the batch and provide expected counts before committing", 400);

    const company = currentCompanyId();
    const notes: string[] = [];
    let input: BatchRowInput[] = body.rows ?? [];
    if (body.csv !== undefined) {
      const parsed = catalogFromCsv(body.csv);
      if (parsed.ignoredColumns.length) notes.push("On hand and average cost are read-only here; use Adjustments");
      if (parsed.unknownColumns.length) notes.push(`Unknown columns ignored: ${parsed.unknownColumns.join(", ")}`);
      input = parsed.rows.map(({ row, fields }) => ({
        row,
        id: fields.id ? (/^\d+$/.test(fields.id) ? Number(fields.id) : fields.id) : undefined,
        hash: fields.row_hash,
        fields,
        csv: fields,
      }));
    }
    if (input.length > MAX_ROWS) throw new DomainError("A batch can contain at most 2,000 rows", 400);
    const otherCompany = input.find(({ csv }) => csv?.company && csv.company !== company)?.csv?.company;
    if (otherCompany) throw new DomainError(`This file is from company ${otherCompany}`, 400);

    const batchId = randomUUID();
    const actor = actorOf(request);
    const run = async (tx: Tx) => {
      const { rows, summary, writes } = await planBatch(tx, input, body.commit);
      if (rows.some((row) => row.flags?.includes("sku_rename"))) {
        notes.push("Old SKU stops scanning; past documents will print the new SKU");
      }
      const result = { commit: false, batchId, company, summary, notes, rows };
      if (!body.commit || summary.error || summary.conflict) return result;
      if (summary.create !== body.expect!.create || summary.update !== body.expect!.update) {
        return { ...result, error: "The catalog changed since your preview; check the new preview" };
      }

      const events: Prisma.AuditEventCreateManyInput[] = [];
      for (const write of writes) {
        const item = write.action === "item.created"
          ? await createItem(tx, write.data)
          : await tx.item.update({ where: { id: write.id }, data: write.data });
        if (write.action === "item.updated" && ("name" in write.changes || "priceCents" in write.changes)) {
          await enqueueProductUpdate(tx, item.id);
        }
        write.row.id = item.id;
        const changes = write.action === "item.updated" ? write.changes : Object.fromEntries(
          Object.entries(write.data).filter(([, value]) => value !== undefined).map(([key, value]) => [key, [null, value]]),
        );
        events.push({
          actor, action: write.action, subjectType: "Item", subjectId: item.id,
          detail: { batchId, source: body.source, changes },
        });
      }
      if (events.length) {
        await tx.auditEvent.createMany({ data: events });
        await audit(tx, actor, "items.batch", "Item", null, { batchId, company, source: body.source, summary });
      }
      return { ...result, commit: true };
    };

    const result = body.commit ? await inTx(db, run, { timeout: 120_000 }) : await run(db);
    if ("error" in result) return reply.status(409).send(result);
    return result;
  });
}
