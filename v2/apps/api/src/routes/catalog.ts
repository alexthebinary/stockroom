import { DomainError, parseCsv, parseUsd } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../app";
import { audit } from "../audit";
import { addBarcode, lookupCode } from "../catalog";
import { enqueueProductUpdate } from "../channels/outbox";
import { inTx } from "../db";
import type { Item } from "../generated/prisma/client";
import { actorOf, idParam, notFound, parse } from "../http";
import { guardItemPatch, rowHash } from "../itemGuard";
import { withBundleInfo } from "./bundles";

const JOBS = ["CLERK", "ACCOUNTING", "ADMIN"] as const;

const profileBody = z.object({
  name: z.string().trim().min(1).max(60),
  job: z.enum(JOBS),
  email: z.string().trim().email().toLowerCase().optional(),
});
const profileUpdate = profileBody.partial().extend({ isActive: z.boolean().optional() });

function parseProfile<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = z.safeParse(schema, body);
  if (result.success) return result.data;
  if (result.error.issues.some((issue) => issue.path[0] === "email")) {
    throw new DomainError("Enter a valid email address", 400);
  }
  return parse(schema, body);
}

const warehouseBody = z.object({ code: z.string().trim().min(1).max(12).toUpperCase(), name: z.string().trim().min(1) });
const vendorBody = z.object({
  name: z.string().trim().min(1),
  kind: z.enum(["SUPPLIER", "CARRIER"]).default("SUPPLIER"),
  email: z.string().trim().email().optional().or(z.literal("").transform(() => undefined)),
  phone: z.string().trim().optional(),
  address: z.string().trim().optional(),
  paymentTermsDays: z.number().int().min(0).max(365).default(30),
});
/** Free-text grouping label; blank means none. Absent stays absent so a partial update leaves it alone. */
const label = z
  .string()
  .trim()
  .max(60)
  .transform((v) => v || null)
  .nullish();
const itemBody = z.object({
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1),
  weightKg: z.number().positive().nullish(),
  serialNumber: label,
  modelNumber: label,
  lengthCm: z.number().positive().nullish(),
  widthCm: z.number().positive().nullish(),
  heightCm: z.number().positive().nullish(),
  brand: label,
  category: label,
  trackingMode: z.enum(["NONE", "SERIAL"]).default("NONE"),
  condition: z.enum(["NEW", "OPEN_BOX", "REFURBISHED", "DAMAGED"]).default("NEW"),
  conditionOfId: z.number().int().positive().nullish(),
  defaultVendorId: z.number().int().positive().nullish(),
  reorderPoint: z.number().int().min(0).nullish(),
  reorderQty: z.number().int().min(0).nullish(),
  priceCents: z.number().int().min(0).nullish(),
  lastCostCents: z.number().int().min(0).default(0),
  barcodes: z.array(z.object({ raw: z.string().trim().min(1), packQty: z.number().int().positive().default(1) })).default([]),
  vendorItems: z
    .array(z.object({ vendorId: z.number().int().positive(), vendorSku: z.string().trim().min(1), lastCostCents: z.number().int().min(0).nullish() }))
    .default([]),
});

// Create defaults (tracking, condition, last cost) are omitted so a partial save leaves them alone.
const itemUpdate = itemBody
  .omit({ barcodes: true, vendorItems: true, trackingMode: true, condition: true, lastCostCents: true })
  .partial()
  .extend({
    isActive: z.boolean().optional(),
    isBundle: z.boolean().optional(),
    isSample: z.boolean().optional(),
    trackingMode: z.enum(["NONE", "SERIAL"]).optional(),
    condition: z.enum(["NEW", "OPEN_BOX", "REFURBISHED", "DAMAGED"]).optional(),
    lastCostCents: z.number().int().min(0).optional(),
  });

export function registerCatalog(app: FastifyInstance, { db }: Deps) {
  // ── Profiles ("who's working") ──
  app.get("/api/profiles", async ({ profile }) => {
    const people = await db.profile.findMany({ where: { isActive: true }, orderBy: { id: "asc" }, omit: { email: true } });
    // The picker needs names and roles. The editor only needs the selected person's email.
    return people.map((person) => person.id === profile?.id ? { ...person, email: profile.email } : person);
  });
  app.post("/api/profiles", async (request) => {
    const body = parseProfile(profileBody, request.body);
    return db.profile.create({ data: body });
  });
  app.put("/api/profiles/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    const body = parseProfile(profileUpdate, request.body);
    return db.profile.update({ where: { id }, data: body });
  });

  // ── Warehouses ──
  app.get("/api/warehouses", async () => db.warehouse.findMany({ where: { isActive: true }, orderBy: { id: "asc" } }));
  app.post("/api/warehouses", async (request) => db.warehouse.create({ data: parse(warehouseBody, request.body) }));
  app.put("/api/warehouses/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    return db.warehouse.update({ where: { id }, data: parse(warehouseBody.partial().extend({ isActive: z.boolean().optional() }), request.body) });
  });

  // ── Vendors ──
  app.get("/api/vendors", async (request) => {
    const { kind } = parse(z.object({ kind: z.enum(["SUPPLIER", "CARRIER"]).optional() }), request.query);
    return db.vendor.findMany({ where: { isActive: true, ...(kind ? { kind } : {}) }, orderBy: { name: "asc" } });
  });
  app.post("/api/vendors", async (request) => db.vendor.create({ data: parse(vendorBody, request.body) }));
  app.put("/api/vendors/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    return db.vendor.update({ where: { id }, data: parse(vendorBody.partial().extend({ isActive: z.boolean().optional() }), request.body) });
  });

  // ── Items ──
  app.get("/api/items", async (request) => {
    const { search, brand, category, warehouseId } = parse(z.object({
      search: z.string().trim().optional(),
      brand: z.string().trim().optional(),
      category: z.string().trim().optional(),
      warehouseId: z.coerce.number().int().positive().optional(),
    }), request.query);
    const found = await db.item.findMany({
      where: {
        isActive: true,
        ...(brand ? { brand } : {}),
        ...(category ? { category } : {}),
        ...(search
          ? {
              OR: [
                { sku: { contains: search, mode: "insensitive" } },
                { name: { contains: search, mode: "insensitive" } },
                { brand: { contains: search, mode: "insensitive" } },
                { category: { contains: search, mode: "insensitive" } },
                { barcodes: { some: { raw: { contains: search } } } },
              ],
            }
          : {}),
      },
      include: { barcodes: true },
      orderBy: { sku: "asc" },
      take: 200,
    });
    const enriched = await withBundleInfo(db, found);
    if (!warehouseId) return enriched;
    return stockAtWarehouse(db, enriched, warehouseId);
  });
  /** The brands and categories in use, for the filter lists and the item form's suggestions. */
  app.get("/api/items/facets", async () => {
    const [brands, categories] = await Promise.all([
      db.item.findMany({ where: { isActive: true, brand: { not: null } }, select: { brand: true }, distinct: ["brand"], orderBy: { brand: "asc" } }),
      db.item.findMany({ where: { isActive: true, category: { not: null } }, select: { category: true }, distinct: ["category"], orderBy: { category: "asc" } }),
    ]);
    return { brands: brands.map((r) => r.brand!), categories: categories.map((r) => r.category!) };
  });
  app.get("/api/items/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    const item = await db.item.findUnique({ where: { id }, include: { barcodes: true, vendorItems: { include: { vendor: true } }, variants: true, conditionOf: true } });
    if (!item) throw notFound("Item");
    const [balances, pool] = await Promise.all([db.stockBalance.findMany({ where: { itemId: id } }), db.costPool.findUnique({ where: { itemId: id } })]);
    return { ...item, balances, pool, rowHash: rowHash(item) };
  });
  app.post("/api/items", async (request) => {
    const body = parse(itemBody, request.body);
    return inTx(db, async (tx) => createItem(tx, body));
  });
  app.put("/api/items/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    const body = parse(itemUpdate, request.body);
    return inTx(db, async (tx) => {
      const [current] = await tx.$queryRaw<Item[]>`
        SELECT * FROM "Item" WHERE id = ${id} FOR UPDATE`;
      if (!current) throw notFound("Item");

      if (body.sku !== undefined && body.sku !== current.sku) {
        // Different item rows can compete for the same case-insensitive SKU.
        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(current_schema() || ':item-sku:' || lower(${body.sku}), 0))::text`;
      }
      const { data, changes, errors } = await guardItemPatch(tx, current, body);
      const [error] = errors;
      if (error) throw new DomainError(error.message, error.status);
      if (Object.keys(changes).length === 0) return { ...current, rowHash: rowHash(current) };

      const item = await tx.item.update({ where: { id }, data });
      if ("name" in changes || "priceCents" in changes) await enqueueProductUpdate(tx, id);
      await audit(tx, actorOf(request), "item.updated", "Item", id, { changes });
      return { ...item, rowHash: rowHash(item) };
    });
  });
  /** Teach an item a barcode — the mapping step for an unknown scan. */
  app.post("/api/items/:id/barcodes", async (request) => {
    const { id } = parse(idParam, request.params);
    const body = parse(z.object({ raw: z.string().trim().min(1), packQty: z.number().int().positive().default(1) }), request.body);
    return inTx(db, async (tx) => {
      const barcode = await addBarcode(tx, id, body.raw, body.packQty);
      await audit(tx, actorOf(request), "barcode.learned", "Item", id, { raw: body.raw });
      return barcode;
    });
  });

  app.get("/api/lookup", async (request) => {
    const { code, vendorId } = parse(z.object({ code: z.string().min(1), vendorId: z.coerce.number().int().positive().optional() }), request.query);
    const match = await lookupCode(db, code, vendorId);
    if (!match) return { match: null };
    const item = await db.item.findUnique({ where: { id: match.itemId } });
    return { match: { ...match, item } };
  });

  // ── CSV import (setup wizard steps 5 and 6) ──
  app.post("/api/import/:kind", async (request) => {
    const { kind } = parse(z.object({ kind: z.enum(["vendors", "items"]) }), request.params);
    const { csv, commit } = parse(z.object({ csv: z.string(), commit: z.boolean().default(false) }), request.body);
    const rows = parseCsv(csv);
    if (rows.length === 0) throw new DomainError("The file has a header row but no data rows", 400);
    const vendors = await db.vendor.findMany();
    const results = rows.map((row, index) => {
      try {
        return { row: index + 2, ok: true as const, data: kind === "vendors" ? vendorFromCsv(row) : itemFromCsv(row, vendors) };
      } catch (error) {
        return { row: index + 2, ok: false as const, error: (error as Error).message };
      }
    });
    if (!commit || results.some((r) => !r.ok)) return { commit: false, results };
    await inTx(db, async (tx) => {
      for (const r of results) {
        if (!r.ok) continue;
        if (kind === "vendors") await tx.vendor.create({ data: r.data as z.infer<typeof vendorBody> });
        else await createItem(tx, r.data as z.infer<typeof itemBody>);
      }
    });
    return { commit: true, results };
  });
}

type ListedItem = {
  id: number;
  isBundle: boolean;
  available?: number;
  availableByWarehouse?: Record<string, number>;
};

/** On-hand and awaiting-bill figures for one warehouse, dropping rows with none of either. */
async function stockAtWarehouse<T extends ListedItem>(db: Deps["db"], items: T[], warehouseId: number) {
  const warehouse = await db.warehouse.findFirst({ where: { id: warehouseId, isActive: true }, select: { id: true } });
  if (!warehouse || items.length === 0) return items;
  const ids = items.map((item) => item.id);
  const [balances, transit] = await Promise.all([
    db.stockBalance.findMany({ where: { warehouseId, itemId: { in: ids } } }),
    db.systemStockBalance.findMany({
      where: { warehouseId, kind: "TRANSFER_IN_TRANSIT", itemId: { in: ids } },
      select: { itemId: true, qty: true },
    }),
  ]);
  return items.flatMap((item) => {
    if (item.isBundle) {
      const available = item.availableByWarehouse?.[String(warehouseId)] ?? 0;
      if (available <= 0) return [];
      return [{ ...item, available, onHand: available, held: 0, transferInTransit: 0 }];
    }
    const balance = balances.find((row) => row.itemId === item.id);
    const onHand = balance?.onHand ?? 0;
    const held = balance?.held ?? 0;
    const transferInTransit = transit.find((row) => row.itemId === item.id)?.qty ?? 0;
    if (onHand === 0 && held === 0 && transferInTransit === 0) return [];
    return [{ ...item, onHand, held, transferInTransit }];
  });
}

export async function createItem(tx: Parameters<typeof addBarcode>[0], body: z.infer<typeof itemBody> & { isSample?: boolean }) {
  const { barcodes, vendorItems, ...fields } = body;
  const item = await tx.item.create({ data: fields });
  for (const b of barcodes) {
    try {
      await addBarcode(tx, item.id, b.raw, b.packQty);
    } catch {
      throw new DomainError(`Barcode ${b.raw} already belongs to another item`, 409);
    }
  }
  for (const v of vendorItems) await tx.vendorItem.create({ data: { ...v, itemId: item.id } });
  return item;
}

function vendorFromCsv(row: Record<string, string>) {
  return parse(vendorBody, {
    name: row.name,
    kind: (row.kind || "SUPPLIER").toUpperCase(),
    email: row.email || undefined,
    phone: row.phone || undefined,
    address: row.address || undefined,
    paymentTermsDays: row.terms_days ? Number(row.terms_days) : 30,
  });
}

function itemFromCsv(row: Record<string, string>, vendors: { id: number; name: string }[]) {
  const vendor = row.vendor ? vendors.find((v) => v.name.toLowerCase() === row.vendor!.toLowerCase()) : undefined;
  if (row.vendor && !vendor) throw new Error(`No vendor called "${row.vendor}" — import vendors first`);
  const cost = row.cost ? parseUsd(row.cost) : 0;
  if (cost == null) throw new Error(`"${row.cost}" is not a dollar amount`);
  return parse(itemBody, {
    sku: row.sku,
    name: row.name,
    weightKg: row.weight_kg ? Number(row.weight_kg) : undefined,
    lengthCm: row.length_cm ? Number(row.length_cm) : undefined,
    widthCm: row.width_cm ? Number(row.width_cm) : undefined,
    heightCm: row.height_cm ? Number(row.height_cm) : undefined,
    brand: row.brand || undefined,
    category: row.category || undefined,
    trackingMode: (row.tracking || "NONE").toUpperCase() === "SERIAL" ? "SERIAL" : "NONE",
    defaultVendorId: vendor?.id,
    lastCostCents: cost,
    barcodes: row.barcode ? [{ raw: row.barcode, packQty: row.pack_qty ? Number(row.pack_qty) : 1 }] : [],
    vendorItems: vendor && row.vendor_sku ? [{ vendorId: vendor.id, vendorSku: row.vendor_sku, lastCostCents: cost }] : [],
  });
}
