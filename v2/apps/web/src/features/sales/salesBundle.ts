import type { Item } from "../../lib/types";

/** A bundle picked on a sales order: sold as one line with its own price, posted as its component items. */
export type BundlePick = { key: string; bundleId: string | null; qty: number; price: number };

export type ExpandedLine = { itemId: number; qtyOrdered: number; unitPriceCents: number };

/** Bundle items that have a recipe and can be picked on a sales order. */
export function pickableBundles(items: Item[]): Item[] {
  return items.filter((item) => item.isBundle && (item.components?.length ?? 0) > 0);
}

/** Dollars to show when a bundle is chosen: the bundle's own selling price. */
export function bundlePriceDollars(bundle: Item | undefined): number {
  return (bundle?.priceCents ?? 0) / 100;
}

/** A new pick for a just-chosen bundle: one unit at the bundle's own selling price. */
export function newBundlePick(bundle: Item, key: string): BundlePick {
  return { key, bundleId: String(bundle.id), qty: 1, price: bundlePriceDollars(bundle) };
}

/** The pick after its bundle is changed in the line's dropdown: the price follows the newly chosen bundle. */
export function changeBundle(pick: BundlePick, bundles: Item[], value: string | null): BundlePick {
  return { ...pick, bundleId: value, price: bundlePriceDollars(bundles.find((b) => String(b.id) === value)) };
}

/**
 * Turn bundle picks into component order lines. The bundle's total (price × qty) is spread over its
 * components by their list price (by quantity when none has one); the per-unit rounding is the only drift.
 * Components shared by two picks, or with a plain line, are added up (an item may appear once per order).
 */
export function expandBundles(picks: BundlePick[], items: Item[]): ExpandedLine[] {
  const out = new Map<number, { qty: number; cents: number }>();
  for (const pick of picks) {
    const bundle = items.find((item) => String(item.id) === pick.bundleId);
    if (!bundle?.components?.length) continue;
    const byId = new Map(items.map((item) => [item.id, item]));
    const parts = bundle.components.map((c) => ({ id: c.id, qty: c.qty * pick.qty, weight: c.qty * pick.qty * Math.max(byId.get(c.id)?.priceCents ?? 0, 0) }));
    const totalWeight = parts.reduce((s, p) => s + p.weight, 0);
    const totalQty = parts.reduce((s, p) => s + p.qty, 0);
    const total = Math.round(pick.price * 100) * pick.qty;
    for (const part of parts) {
      const share = totalWeight > 0 ? (total * part.weight) / totalWeight : (total * part.qty) / totalQty;
      const prev = out.get(part.id) ?? { qty: 0, cents: 0 };
      out.set(part.id, { qty: prev.qty + part.qty, cents: prev.cents + Math.round(share) });
    }
  }
  return [...out.entries()].map(([itemId, v]) => ({ itemId, qtyOrdered: v.qty, unitPriceCents: Math.round(v.cents / v.qty) }));
}
