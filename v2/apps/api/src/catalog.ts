import { barcodeKey, parseGs1 } from "@pi/domain";
import type { Db, Tx } from "./db";

export type Match = { itemId: number; packQty: number; via: "BARCODE" | "VENDOR_SKU" | "SKU" };

export async function lookupBarcode(tx: Tx | Db, raw: string): Promise<Match | null> {
  const barcode = await tx.itemBarcode.findUnique({ where: { code: barcodeKey(raw) }, include: { item: true } });
  return barcode?.item.isActive ? { itemId: barcode.itemId, packQty: barcode.packQty, via: "BARCODE" } : null;
}

export async function lookupSku(tx: Tx | Db, raw: string): Promise<Match | null> {
  const item = await tx.item.findFirst({ where: { sku: { equals: raw.trim(), mode: "insensitive" }, isActive: true } });
  return item ? { itemId: item.id, packQty: 1, via: "SKU" } : null;
}

/**
 * What did the clerk just scan? A barcode (normalised so UPC-A, EAN-13 and
 * GTIN-14 meet), then this vendor's own item number, then our SKU. A case
 * barcode brings its pack quantity, so one scan of a case of 12 counts 12.
 */
export async function lookupCode(tx: Tx | Db, raw: string, vendorId?: number | null): Promise<(Match & { serial?: string }) | null> {
  const barcode = await lookupBarcode(tx, raw);
  if (barcode) return { ...barcode, serial: parseGs1(raw)?.serial };
  const text = raw.trim();
  if (vendorId) {
    const vendorItem = await tx.vendorItem.findFirst({ where: { vendorId, vendorSku: { equals: text, mode: "insensitive" } } });
    if (vendorItem) return { itemId: vendorItem.itemId, packQty: 1, via: "VENDOR_SKU" };
  }
  return lookupSku(tx, text);
}

/** Teach the catalog a barcode (setup, or mapping an unknown scan). Refuses one already in use. */
export async function addBarcode(tx: Tx, itemId: number, raw: string, packQty = 1) {
  return tx.itemBarcode.create({ data: { itemId, raw: raw.trim(), code: barcodeKey(raw), packQty } });
}
