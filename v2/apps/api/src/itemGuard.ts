import { createHash } from "node:crypto";
import type { Tx } from "./db";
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
