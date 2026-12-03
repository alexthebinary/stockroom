import { createHash } from "node:crypto";
import { barcodeKey, formatUsd, parseUsd, type CatalogColumn } from "@pi/domain";
import { z } from "zod";
import { Prisma, type Tx } from "./db";
import type { Item } from "./generated/prisma/client";

export const EDITABLE = [
  "sku", "name", "brand", "category", "modelNumber", "serialNumber",
  "weightKg", "lengthCm", "widthCm", "heightCm", "defaultVendorId",
  "reorderPoint", "reorderQty", "priceCents", "isActive",
] as const;
export const CREATE_ONLY = ["trackingMode", "condition", "lastCostCents", "barcodes", "vendorItems"] as const;
// Stock and ledger figures are excluded from the update allowlist.
export const PROTECTED = ["conditionOfId", "isBundle", "isSample", "balances", "pool", "movements"] as const;

// An empty item may still change its tracking mode as a setup correction.
const UPDATE_FIELDS = [...EDITABLE, "trackingMode"] as const;
type UpdateField = (typeof UPDATE_FIELDS)[number];
type ItemData = Partial<Pick<Item, UpdateField>>;
type ItemPatch = ItemData & Partial<Pick<Item, "condition" | "conditionOfId" | "lastCostCents" | "isBundle" | "isSample">>;
type Changes = Partial<Record<UpdateField, [Item[UpdateField], Item[UpdateField]]>>;
type GuardError = { status: 400 | 409; message: string };

export function rowHash(item: Pick<Item, (typeof EDITABLE)[number]>) {
  return createHash("sha256")
    .update(JSON.stringify(EDITABLE.map((field) => item[field])))
    .digest("hex")
    .slice(0, 12);
}

/** Compare stored values. Missing fields in a partial patch leave the current value alone. */
export function diffFields(current: Pick<Item, UpdateField>, next: ItemData): Changes {
  const changes: Changes = {};
  for (const field of UPDATE_FIELDS) {
    const value = next[field];
    if (value !== undefined && value !== current[field]) changes[field] = [current[field], value];
  }
  return changes;
}

/** Count stock across all warehouses in one snapshot, including units between warehouses. */
export async function stockState(tx: Tx, ids: readonly number[]): Promise<Map<number, number>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.$queryRaw<{ itemId: number; units: number }[]>`
    SELECT "itemId", SUM(units)::float8 AS units
    FROM (
      SELECT "itemId", ABS("onHand"::bigint) + ABS("held"::bigint) AS units
      FROM "StockBalance"
      WHERE "itemId" = ANY(${ids}::int[]) AND ("onHand" <> 0 OR "held" <> 0)
      UNION ALL
      SELECT "itemId", ABS("qty"::bigint) AS units
      FROM "SystemStockBalance"
      WHERE "itemId" = ANY(${ids}::int[]) AND "kind" = 'TRANSFER_IN_TRANSIT' AND "qty" <> 0
    ) AS stock
    GROUP BY "itemId"`;
  return new Map(rows.map(({ itemId, units }) => [itemId, units]));
}

/** Supply the result of stockState for multiple rows to reuse one stock query. */
export async function guardItemPatch(tx: Tx, current: Item, patch: ItemPatch, stock?: ReadonlyMap<number, number>) {
  const errors: GuardError[] = [];
  const differs = (field: keyof ItemPatch) => patch[field] !== undefined && patch[field] !== current[field];
  if (differs("condition") || differs("conditionOfId")) {
    errors.push({ status: 400, message: "Change condition with Reclassify on the item page" });
  }
  if (differs("lastCostCents")) {
    errors.push({ status: 400, message: "Last cost comes from bills; it can't be edited here" });
  }
  if (differs("isBundle") || differs("isSample")) {
    errors.push({ status: 400, message: "Bundle and sample flags can't be edited here" });
  }

  const changeTracking = differs("trackingMode");
  const deactivate = current.isActive && patch.isActive === false;
  if (changeTracking || deactivate) {
    const units = (stock ?? await stockState(tx, [current.id])).get(current.id) ?? 0;
    if (units && changeTracking) {
      errors.push({ status: 409, message: `Tracking can't change while ${units} units are in stock` });
    }
    if (units && deactivate) {
      errors.push({ status: 409, message: `Item holds ${units} units; move or adjust them first` });
    }
    if (deactivate) {
      const usedIn = await tx.bundleComponent.findFirst({
        where: { componentId: current.id, bundle: { isBundle: true, isActive: true } },
        select: { bundle: { select: { sku: true } } },
        orderBy: { bundleId: "asc" },
      });
      if (usedIn) errors.push({ status: 409, message: `Used in bundle ${usedIn.bundle.sku}` });
    }
  }

  if (patch.sku !== undefined && patch.sku !== current.sku) {
    const [taken] = await tx.$queryRaw<{ id: number; sku: string }[]>`
      SELECT id, sku FROM "Item"
      WHERE id <> ${current.id} AND lower(sku) = lower(${patch.sku})
      ORDER BY id LIMIT 1`;
    if (taken) errors.push({ status: 409, message: `SKU ${patch.sku} is taken by item #${taken.id} (${taken.sku})` });
  }
  if (patch.defaultVendorId != null) {
    const vendor = await tx.vendor.findUnique({ where: { id: patch.defaultVendorId }, select: { id: true } });
    if (!vendor) errors.push({ status: 400, message: `Vendor #${patch.defaultVendorId} was not found` });
  }

  const changes: Changes = errors.length ? {} : diffFields(current, patch);
  const changedFields = UPDATE_FIELDS.filter((field) => changes[field] !== undefined);
  const data: ItemData = Object.fromEntries(changedFields.map((field) => [field, patch[field]]));
  return { data, changes, errors };
}

const unsignedInt = z.number().int().min(0).max(2_147_483_647);
const positiveInt = unsignedInt.positive();
const label = z.string().trim().max(60).transform((value) => value || null).nullish();
const measurement = z.number().finite().nonnegative().nullish();
const batchFields = z.object({
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1),
  brand: label,
  category: label,
  modelNumber: label,
  serialNumber: label,
  weightKg: measurement,
  lengthCm: measurement,
  widthCm: measurement,
  heightCm: measurement,
  defaultVendorId: positiveInt.nullish(),
  reorderPoint: unsignedInt.nullish(),
  reorderQty: unsignedInt.nullish(),
  priceCents: unsignedInt.nullish(),
  isActive: z.boolean(),
  trackingMode: z.enum(["NONE", "SERIAL"]),
  condition: z.enum(["NEW", "OPEN_BOX", "REFURBISHED", "DAMAGED"]),
  lastCostCents: unsignedInt,
  barcodes: z.array(z.object({ raw: z.string().trim().min(1), packQty: positiveInt.default(1) })),
  vendorItems: z.array(z.object({
    vendorId: positiveInt, vendorSku: z.string().trim().min(1), lastCostCents: unsignedInt.nullish(),
  })),
  conditionOfId: positiveInt.nullish(),
  isBundle: z.boolean(),
  isSample: z.boolean(),
}).partial();

type BatchFields = z.output<typeof batchFields>;
type Vendor = { id: number; name: string };

const MEASUREMENTS = {
  weightKg: { column: "weight_lb", metric: "weight_kg", scale: 2.2046226218, unit: "lb" },
  lengthCm: { column: "length_in", metric: "length_cm", scale: 1 / 2.54, unit: "in" },
  widthCm: { column: "width_in", metric: "width_cm", scale: 1 / 2.54, unit: "in" },
  heightCm: { column: "height_in", metric: "height_cm", scale: 1 / 2.54, unit: "in" },
} as const;
type Measurement = keyof typeof MEASUREMENTS;
const measurementFields = Object.keys(MEASUREMENTS) as Measurement[];
const COLUMNS = {
  sku: "sku", name: "name", brand: "brand", category: "category",
  modelNumber: "model_number", serialNumber: "serial_number",
  weightKg: "weight_lb", lengthCm: "length_in", widthCm: "width_in", heightCm: "height_in",
  defaultVendorId: "vendor", reorderPoint: "reorder_point", reorderQty: "reorder_qty",
  priceCents: "price", isActive: "active", trackingMode: "tracking", condition: "condition",
} as const satisfies Record<UpdateField | "condition", CatalogColumn>;
type DisplayField = keyof typeof COLUMNS;

function catalogValue(field: DisplayField, value: Item[DisplayField], vendors: ReadonlyMap<number, string>) {
  if (value == null) return null;
  switch (field) {
    case "weightKg": case "lengthCm": case "widthCm": case "heightCm":
      return Number((Number(value) * MEASUREMENTS[field].scale).toFixed(3));
    case "defaultVendorId": return vendors.get(Number(value))?.trim() || null;
    case "priceCents": return (Number(value) / 100).toFixed(2);
    case "isActive": return value ? "yes" : "no";
    default: return typeof value === "string" ? value.trim() || null : Number(value);
  }
}

export function catalogItemFields(item: Item, vendors: ReadonlyMap<number, string>) {
  return Object.fromEntries((Object.keys(COLUMNS) as DisplayField[]).map((field) =>
    [COLUMNS[field], catalogValue(field, item[field], vendors)],
  ));
}

function displayValue(field: DisplayField, value: Item[DisplayField], vendors: ReadonlyMap<number, string>) {
  if (value == null) return null;
  if (field === "priceCents") return formatUsd(Number(value));
  const formatted = catalogValue(field, value, vendors);
  if (field in MEASUREMENTS) return `${formatted} ${MEASUREMENTS[field as Measurement].unit}`;
  return formatted == null ? null : String(formatted);
}

export type BatchRowInput = {
  row: number;
  id?: unknown;
  hash?: unknown;
  fields: Record<string, unknown>;
  csv?: Record<string, string>;
};

const decimalCell = (value: string) => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
  ? Number(value)
  : NaN;

function csvFields(fields: Record<string, string>, vendors: ReadonlyMap<string, Vendor>, errors: string[]) {
  const vendor = fields.vendor ? vendors.get(fields.vendor.toLowerCase()) : undefined;
  if (fields.vendor && !vendor) errors.push(`No vendor called "${fields.vendor}"`);
  const dollars = (field: string) => {
    const value = fields[field];
    if (value === undefined || value === "") return undefined;
    const amount = parseUsd(value);
    if (amount == null) errors.push(`"${value}" is not a dollar amount (${field})`);
    return amount ?? undefined;
  };
  const imperial = measurementFields.some((field) => fields[MEASUREMENTS[field].column]);
  const metric = measurementFields.some((field) => fields[MEASUREMENTS[field].metric]);
  if (imperial && metric) errors.push("Use either kg/cm or lb/in in a row");
  const measures = Object.fromEntries(measurementFields.map((field) => {
    const { column, metric: metricColumn, scale } = MEASUREMENTS[field];
    const text = metric ? fields[metricColumn] ?? fields[column] : fields[column] ?? fields[metricColumn];
    return [field, text ? decimalCell(text) / (metric ? 1 : scale) : text === "" ? null : undefined];
  }));
  const active = fields.active?.toLowerCase();
  const cost = dollars("cost");
  if (fields.vendor_sku && !vendor) errors.push("Vendor SKU requires a vendor");
  if (fields.pack_qty && !fields.barcode) errors.push("Pack quantity requires a barcode");
  return {
    sku: fields.sku,
    name: fields.name,
    brand: fields.brand,
    category: fields.category,
    modelNumber: fields.model_number,
    serialNumber: fields.serial_number,
    ...measures,
    defaultVendorId: fields.vendor === undefined ? undefined : vendor?.id ?? null,
    reorderPoint: fields.reorder_point ? decimalCell(fields.reorder_point) : fields.reorder_point === "" ? null : undefined,
    reorderQty: fields.reorder_qty ? decimalCell(fields.reorder_qty) : fields.reorder_qty === "" ? null : undefined,
    priceCents: fields.price === "" ? null : dollars("price"),
    isActive: !active ? undefined : ["yes", "true", "1"].includes(active) ? true : ["no", "false", "0"].includes(active) ? false : active,
    trackingMode: fields.tracking?.toUpperCase() || undefined,
    condition: fields.condition?.toUpperCase() || undefined,
    lastCostCents: cost,
    barcodes: fields.barcode ? [{ raw: fields.barcode, packQty: fields.pack_qty ? decimalCell(fields.pack_qty) : 1 }] : undefined,
    vendorItems: vendor && fields.vendor_sku ? [{ vendorId: vendor.id, vendorSku: fields.vendor_sku, lastCostCents: cost ?? 0 }] : undefined,
  };
}

type RowStatus = "create" | "update" | "unchanged" | "conflict" | "error";
type RowFlag = "sku_rename" | "maybe_excel_mangled" | "price_removed" | "deactivate" | "reactivate" | "big_price_move" | "matched_by_sku";
type DisplayChange = { field: CatalogColumn; from: string | null; to: string | null };
type BatchResultRow = {
  row: number;
  status: RowStatus;
  id?: number;
  sku: string;
  name: string;
  flags?: RowFlag[];
  errors?: string[];
  changes?: DisplayChange[];
};
type NewItem = Pick<Required<BatchFields>, "sku" | "name" | "trackingMode" | "condition" | "lastCostCents" | "barcodes" | "vendorItems"> & ItemData;
type BatchWrite =
  | { action: "item.created"; row: BatchResultRow; data: NewItem }
  | { action: "item.updated"; row: BatchResultRow; id: number; data: ItemData; changes: Changes };

function groupBy<T, K>(values: readonly T[], keyOf: (value: T) => K) {
  const groups = new Map<K, T[]>();
  for (const value of values) {
    const key = keyOf(value);
    const group = groups.get(key);
    if (group) group.push(value);
    else groups.set(key, [value]);
  }
  return groups;
}

function flagChanges(changes: Changes, flags: RowFlag[]) {
  if (changes.sku) {
    flags.push("sku_rename");
    const [before, after] = changes.sku as [string, string];
    const numeric = /^\d+(\.\d+)?(E\+?\d+)?$/i;
    if ((numeric.test(after) && !numeric.test(before)) || (/^0\d/.test(before) && !/^0\d/.test(after))) {
      flags.push("maybe_excel_mangled");
    }
  }
  if (changes.isActive) flags.push(changes.isActive[1] ? "reactivate" : "deactivate");
  if (changes.priceCents) {
    const [before, after] = changes.priceCents as [number | null, number | null];
    if (after == null) flags.push("price_removed");
    else if (before != null && Math.abs(after - before) * 2 > before) flags.push("big_price_move");
  }
}

function displayChanges(changes: Changes, vendors: ReadonlyMap<number, string>): DisplayChange[] {
  return (Object.entries(changes) as [UpdateField, [Item[UpdateField], Item[UpdateField]]][]).map(([field, [before, after]]) =>
    ({ field: COLUMNS[field], from: displayValue(field, before, vendors), to: displayValue(field, after, vendors) }),
  );
}

function stringCell(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export async function planBatch(tx: Tx, input: BatchRowInput[], lock: boolean) {
  const rows = input.map((row) => ({
    ...row, idValue: positiveInt.safeParse(row.id),
    requestedSku: stringCell(row.csv ? row.csv.sku : row.fields.sku),
  }));
  const ids = rows.flatMap(({ idValue }) => idValue.success ? [idValue.data] : []);
  const skus = [...new Set(rows.map(({ requestedSku }) => requestedSku.toLowerCase()).filter(Boolean))];
  const findItems = () => tx.$queryRaw<Item[]>`
    SELECT * FROM "Item"
    WHERE id = ANY(${ids}::int[]) OR lower(sku) = ANY(${skus}::text[])
    ORDER BY id ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
  let items = await findItems();
  const occupied = new Set(items.map((item) => item.sku.toLowerCase()));
  const unclaimed = skus.filter((sku) => !occupied.has(sku));
  if (lock && unclaimed.length) {
    // Match the PUT route's advisory lock when claiming a previously unused SKU.
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(lock_id)::text FROM (
        SELECT DISTINCT hashtextextended(current_schema() || ':item-sku:' || sku, 0) AS lock_id
        FROM unnest(${unclaimed}::text[]) AS requested(sku)
      ) AS locks ORDER BY lock_id`;
    items = await findItems();
  }

  const itemsById = new Map(items.map((item) => [item.id, item]));
  const itemsBySku = groupBy(items, (item) => item.sku.toLowerCase());
  const [vendors, stock] = await Promise.all([
    tx.vendor.findMany({ select: { id: true, name: true }, orderBy: { id: "asc" } }),
    stockState(tx, items.map((item) => item.id)),
  ]);
  const vendorNames = new Map(vendors.map((vendor) => [vendor.id, vendor.name]));
  const vendorsByName = groupBy(vendors, (vendor) => vendor.name.trim().toLowerCase());
  const vendorLookup = new Map([...vendorsByName].map(([name, matches]) => [name, matches[0]!]));

  const prepared = rows.map((row) => {
    const errors: string[] = [];
    const flags: RowFlag[] = [];
    const matched = itemsBySku.get(row.requestedSku.toLowerCase()) ?? [];
    const bySku = row.id === undefined && matched.length > 0;
    const current = row.idValue.success ? itemsById.get(row.idValue.data) : bySku ? matched[0] : undefined;
    const hash = stringCell(row.hash);
    if (row.id !== undefined) {
      if (!row.idValue.success) errors.push("Item id must be a positive integer");
      else if (!current) errors.push(`Item #${row.idValue.data} was not found in this company`);
      if (!hash) errors.push("row_hash missing; download the catalog again");
      if (row.csv && !row.csv.company) errors.push("company missing; download the catalog again");
    }
    if (current?.isBundle) errors.push("SKU is a bundle; edit it on the bundle page");
    if (bySku) {
      flags.push("matched_by_sku");
      if (matched.length > 1) errors.push(`SKU ${row.requestedSku} matches more than one item`);
    }

    const fields = row.csv ? csvFields(row.csv, vendorLookup, errors) : row.fields;
    if (row.csv?.vendor && current && vendorNames.get(current.defaultVendorId ?? 0)?.trim().toLowerCase() === row.csv.vendor.toLowerCase()) {
      fields.defaultVendorId = current.defaultVendorId;
    }
    const parsed = batchFields.safeParse(fields);
    const patch: BatchFields = parsed.success ? parsed.data : {};
    if (!parsed.success) errors.push(...parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`));

    if (current) {
      if (patch.barcodes?.length || patch.vendorItems?.length || row.csv?.pack_qty || row.csv?.vendor_sku ||
          (bySku && patch.lastCostCents !== undefined) ||
          (row.csv && measurementFields.some((field) => row.csv![MEASUREMENTS[field].metric]))) {
        errors.push("Item exists; create-only columns can't change it");
      }
      if (bySku) delete patch.sku;
      // Keep the stored precision and spelling when the exported cell is unchanged.
      for (const field of EDITABLE) {
        const value = patch[field];
        if (value === undefined) continue;
        const same = field === "defaultVendorId" ? value === current[field]
          : catalogValue(field, value, vendorNames) === catalogValue(field, current[field], vendorNames);
        if (same) delete patch[field];
      }
    } else if (row.id === undefined) {
      if (!patch.sku) errors.push("SKU is required");
      if (!patch.name) errors.push("Name is required");
    }
    for (const field of measurementFields) {
      if (patch[field] === 0) errors.push(`${COLUMNS[field]} must be positive`);
    }
    if (patch.defaultVendorId != null && !vendorNames.has(patch.defaultVendorId)) {
      errors.push(`Vendor #${patch.defaultVendorId} was not found`);
    }
    for (const vendor of patch.vendorItems ?? []) {
      if (!vendorNames.has(vendor.vendorId)) errors.push(`Vendor #${vendor.vendorId} was not found`);
    }

    const result: BatchResultRow = {
      row: row.row, status: "unchanged", id: current?.id,
      sku: patch.sku ?? current?.sku ?? row.requestedSku,
      name: patch.name ?? current?.name ?? stringCell(row.csv ? row.csv.name : row.fields.name),
    };
    const stale = current && !bySku && hash !== rowHash(current);
    const contextChanged = current && (["trackingMode", "condition", "conditionOfId", "lastCostCents", "isBundle", "isSample"] as const)
      .some((field) => patch[field] !== undefined && patch[field] !== current[field]);
    // A stale file can be submitted without edits. Its supplied values can still
    // reproduce the original hash, even though they differ from the live item.
    if (current && stale && !contextChanged && rowHash({ ...current, ...patch }) === hash) {
      for (const field of EDITABLE) delete patch[field];
      result.sku = current.sku;
      result.name = current.name;
    }
    return { current, patch, result, errors, flags, stale, create: current === undefined && row.id === undefined };
  });

  const resolved = prepared.filter((row) => row.current);
  const byId = groupBy(resolved, (row) => row.current!.id);
  for (const [id, group] of byId) {
    if (group.length > 1) for (const row of group) row.errors.push(`Item #${id} appears on more than one row`);
  }
  const finalSkus = groupBy(prepared.filter((row) => row.result.sku), (row) => row.result.sku.toLowerCase());
  for (const group of finalSkus.values()) {
    if (group.length > 1) for (const row of group) row.errors.push(`Duplicate SKU ${row.result.sku} in this file`);
  }

  for (const row of resolved) {
    if (!row.patch.sku) continue;
    const collisions = itemsBySku.get(row.patch.sku.toLowerCase()) ?? [];
    for (const taken of collisions) {
      if (taken.id === row.current!.id) continue;
      const renamed = byId.get(taken.id)?.some((other) => other.patch.sku && other.patch.sku.toLowerCase() !== taken.sku.toLowerCase());
      row.errors.push(renamed ? "SKU rename swap: do it in two uploads" : `SKU ${row.patch.sku} is taken by item #${taken.id} (${taken.sku})`);
    }
  }

  const codes = groupBy(prepared.flatMap((row) => row.create
    ? (row.patch.barcodes ?? []).map(({ raw }) => ({ row, raw }))
    : []), ({ raw }) => barcodeKey(raw));
  const existingCodes = codes.size ? await tx.itemBarcode.findMany({ where: { code: { in: [...codes.keys()] } }, select: { code: true } }) : [];
  for (const { code } of existingCodes) {
    for (const { row, raw } of codes.get(code)!) row.errors.push(`Barcode ${raw} already belongs to another item`);
  }
  for (const group of codes.values()) {
    if (group.length > 1) for (const { row, raw } of group) row.errors.push(`Duplicate barcode ${raw} in this file`);
  }

  const writes: BatchWrite[] = [];
  const summary = { create: 0, update: 0, unchanged: 0, conflict: 0, error: 0 };
  for (const { current, patch, result, errors, flags, stale } of prepared) {
    if (!errors.length && current) {
      const guarded = await guardItemPatch(tx, current, patch, stock);
      errors.push(...guarded.errors.map(({ message }) => message));
      if (!errors.length && Object.keys(guarded.changes).length) {
        flagChanges(guarded.changes, flags);
        result.changes = displayChanges(guarded.changes, vendorNames);
        if (stale) {
          result.status = "conflict";
          result.errors = ["Changed in the app since you downloaded it"];
        } else {
          result.status = "update";
          writes.push({ action: "item.updated", row: result, id: current.id, data: guarded.data, changes: guarded.changes });
        }
      }
    }
    if (!errors.length && !current) {
      const { conditionOfId, isBundle, isSample, ...fields } = patch;
      const data: NewItem = {
        ...fields, sku: patch.sku!, name: patch.name!, trackingMode: patch.trackingMode ?? "NONE",
        condition: patch.condition ?? "NEW", lastCostCents: patch.lastCostCents ?? 0,
        barcodes: patch.barcodes ?? [], vendorItems: patch.vendorItems ?? [],
      };
      result.status = "create";
      writes.push({ action: "item.created", row: result, data });
    }
    if (errors.length) {
      result.status = "error";
      result.errors = errors;
    }
    if (flags.length) result.flags = flags;
    summary[result.status]++;
  }
  return { rows: prepared.map(({ result }) => result), summary, writes };
}
