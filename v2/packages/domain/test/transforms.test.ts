/**
 * Contract for packages/domain/src/transforms.ts (builder implements to exactly this).
 * Pure, integer cents only, half-up rounding (Math.floor(x + 0.5)) on cents.
 *
 *   export type TransformInput = {
 *     id: string;
 *     name: string;
 *     brand: string | null;
 *     category: string | null;
 *     modelNumber: string | null;
 *     priceCents: number | null;
 *     avgCostCents: number | null;   // null or 0 = no cost known
 *     lastCostCents: number | null;  // null or 0 = no cost known
 *   };
 *
 *   export type Basis = "avg" | "last";
 *   export type Transform =
 *     | { kind: "markup"; pct: number; basis: Basis }
 *     | { kind: "margin"; pct: number; basis: Basis }              // 0 <= pct < 100, else throws RangeError
 *     | { kind: "adjust"; pct: number } | { kind: "adjust"; amountCents: number }   // signed
 *     | { kind: "round"; to: ".99" | ".95" | ".00" | "0.05"; dir: "up" | "nearest" | "down" }
 *     | { kind: "set"; field: "brand" | "category" | "defaultVendor" | "reorderPoint" | "reorderQty" | "active";
 *         value: string | number | boolean | null }                // null clears
 *     | { kind: "replace"; field: "name" | "brand" | "category" | "modelNumber"; find: string; replace: string;
 *         matchCase?: boolean; wholeCell?: boolean };              // any other field (e.g. "sku") throws
 *
 *   export type TransformResult = {
 *     id: string;
 *     fields: Partial<{ priceCents: number; name: string; brand: string | null; category: string | null;
 *       modelNumber: string | null; defaultVendor: string | null; reorderPoint: number | null;
 *       reorderQty: number | null; active: boolean }>;
 *     skipped?: string;   // reason; when set, fields is {}
 *     flags?: string[];   // e.g. ["below_cost"]
 *   };
 *
 *   applyTransform(items: TransformInput[], t: Transform | Transform[]): TransformResult[]
 *     - One result per input item, same order. An item that needs no change returns { id, fields: {} }.
 *     - An array is a pipeline: steps run in order; markup/margin/adjust/round each take the price
 *       produced by the previous step (the stored priceCents only seeds the first step); only the
 *       final merged fields are returned. A skip at any step skips the item with that reason and
 *       later steps do not run. Flags from all steps are kept. [] = no changes.
 *   Skip reasons (exact strings): "no cost", "no price", "negative price", "would be free",
 *     "name would be empty".
 *   replace: a brand/category/modelNumber that becomes empty becomes null.
 */
import { describe, expect, it } from "vitest";
import { applyTransform, type Transform, type TransformInput } from "../src/transforms";

function item(over: Partial<TransformInput> = {}): TransformInput {
  return {
    id: "i1", name: "Widget", brand: "Acme", category: "Parts", modelNumber: "M-1",
    priceCents: 2000, avgCostCents: 1000, lastCostCents: 800, ...over,
  };
}
const one = (i: TransformInput, t: Transform | Transform[]) => applyTransform([i], t)[0]!;
const price = (i: TransformInput, t: Transform | Transform[]) => one(i, t).fields.priceCents;

describe("markup", () => {
  it("avg basis: cost x (1 + pct/100)", () => {
    expect(one(item(), { kind: "markup", pct: 40, basis: "avg" })).toEqual({ id: "i1", fields: { priceCents: 1400 } });
  });
  it("last basis uses lastCostCents", () => {
    expect(price(item(), { kind: "markup", pct: 50, basis: "last" })).toBe(1200);
  });
  it("rounds half up on cents", () => {
    expect(price(item({ avgCostCents: 1001 }), { kind: "markup", pct: 50, basis: "avg" })).toBe(1502);
  });
  it("skips with 'no cost' for null or zero cost on the chosen basis", () => {
    expect(one(item({ avgCostCents: 0 }), { kind: "markup", pct: 40, basis: "avg" })).toEqual({ id: "i1", fields: {}, skipped: "no cost" });
    expect(one(item({ lastCostCents: null }), { kind: "markup", pct: 40, basis: "last" }).skipped).toBe("no cost");
    expect(one(item({ avgCostCents: null }), { kind: "markup", pct: 40, basis: "avg" }).skipped).toBe("no cost");
  });
  it("allows negative pct and flags below_cost when the result is under cost", () => {
    const r = one(item(), { kind: "markup", pct: -10, basis: "avg" });
    expect(r.fields.priceCents).toBe(900);
    expect(r.flags).toContain("below_cost");
  });
  it("does not flag at or above cost", () => {
    expect(one(item(), { kind: "markup", pct: 0, basis: "avg" }).flags ?? []).not.toContain("below_cost");
    expect(one(item(), { kind: "markup", pct: 10, basis: "avg" }).flags ?? []).not.toContain("below_cost");
  });
  it("works on items with no current price and returns integers", () => {
    const r = one(item({ priceCents: null, avgCostCents: 333 }), { kind: "markup", pct: 33, basis: "avg" });
    expect(Number.isInteger(r.fields.priceCents)).toBe(true);
    expect(r.fields.priceCents).toBe(443);
  });
});

describe("margin", () => {
  it("40% margin on 1000 cents = 1667 (not 1400)", () => {
    expect(price(item(), { kind: "margin", pct: 40, basis: "avg" })).toBe(1667);
  });
  it("50% margin doubles cost; 0% equals cost", () => {
    expect(price(item(), { kind: "margin", pct: 50, basis: "avg" })).toBe(2000);
    expect(price(item(), { kind: "margin", pct: 0, basis: "avg" })).toBe(1000);
  });
  it("last basis", () => {
    expect(price(item(), { kind: "margin", pct: 20, basis: "last" })).toBe(1000);
  });
  it("throws for pct >= 100 or negative", () => {
    expect(() => applyTransform([item()], { kind: "margin", pct: 100, basis: "avg" })).toThrow();
    expect(() => applyTransform([item()], { kind: "margin", pct: 150, basis: "avg" })).toThrow();
    expect(() => applyTransform([item()], { kind: "margin", pct: -1, basis: "avg" })).toThrow();
  });
  it("skips 'no cost'", () => {
    expect(one(item({ avgCostCents: 0 }), { kind: "margin", pct: 40, basis: "avg" }).skipped).toBe("no cost");
  });
});

describe("adjust", () => {
  it("pct, signed", () => {
    expect(price(item(), { kind: "adjust", pct: 10 })).toBe(2200);
    expect(price(item(), { kind: "adjust", pct: -10 })).toBe(1800);
  });
  it("amountCents, signed", () => {
    expect(price(item(), { kind: "adjust", amountCents: 250 })).toBe(2250);
    expect(price(item(), { kind: "adjust", amountCents: -500 })).toBe(1500);
  });
  it("rounds half up", () => {
    expect(price(item({ priceCents: 1005 }), { kind: "adjust", pct: 10 })).toBe(1106);
  });
  it("skips 'no price'", () => {
    expect(one(item({ priceCents: null }), { kind: "adjust", pct: 10 })).toEqual({ id: "i1", fields: {}, skipped: "no price" });
  });
  it("skips a negative result", () => {
    expect(one(item(), { kind: "adjust", amountCents: -2500 })).toEqual({ id: "i1", fields: {}, skipped: "negative price" });
  });
  it("skips a zero result as 'would be free'", () => {
    expect(one(item(), { kind: "adjust", amountCents: -2000 }).skipped).toBe("would be free");
    expect(one(item(), { kind: "adjust", pct: -100 }).skipped).toBe("would be free");
  });
});

describe("round", () => {
  const r = (p: number, to: ".99" | ".95" | ".00" | "0.05", dir: "up" | "nearest" | "down") =>
    one(item({ priceCents: p }), { kind: "round", to, dir });

  it(".99 up / down / nearest", () => {
    expect(r(1000, ".99", "up").fields.priceCents).toBe(1099);
    expect(r(1099, ".99", "up").fields.priceCents).toBe(1099);
    expect(r(1050, ".99", "down").fields.priceCents).toBe(999);
    expect(r(1099, ".99", "down").fields.priceCents).toBe(1099);
    expect(r(1048, ".99", "nearest").fields.priceCents).toBe(999);
    expect(r(1051, ".99", "nearest").fields.priceCents).toBe(1099);
  });
  it(".99 nearest tie goes up", () => {
    expect(r(1049, ".99", "nearest").fields.priceCents).toBe(1099);
  });
  it(".99 down never goes below 0.99", () => {
    expect(r(50, ".99", "down").fields.priceCents).toBe(99);
    expect(r(99, ".99", "down").fields.priceCents).toBe(99);
    expect(r(50, ".99", "nearest").fields.priceCents).toBe(99);
  });
  it(".95", () => {
    expect(r(1000, ".95", "up").fields.priceCents).toBe(1095);
    expect(r(1000, ".95", "down").fields.priceCents).toBe(995);
    expect(r(1044, ".95", "nearest").fields.priceCents).toBe(995);
    expect(r(1045, ".95", "nearest").fields.priceCents).toBe(1095);
  });
  it(".00", () => {
    expect(r(1001, ".00", "up").fields.priceCents).toBe(1100);
    expect(r(1000, ".00", "up").fields.priceCents).toBe(1000);
    expect(r(1099, ".00", "down").fields.priceCents).toBe(1000);
    expect(r(1049, ".00", "nearest").fields.priceCents).toBe(1000);
    expect(r(1050, ".00", "nearest").fields.priceCents).toBe(1100);
  });
  it(".00 down to zero is 'would be free'", () => {
    expect(r(50, ".00", "down").skipped).toBe("would be free");
  });
  it("nearest 0.05", () => {
    expect(r(1001, "0.05", "up").fields.priceCents).toBe(1005);
    expect(r(1005, "0.05", "up").fields.priceCents).toBe(1005);
    expect(r(1004, "0.05", "down").fields.priceCents).toBe(1000);
    expect(r(1002, "0.05", "nearest").fields.priceCents).toBe(1000);
    expect(r(1003, "0.05", "nearest").fields.priceCents).toBe(1005);
  });
  it("skips 'no price'", () => {
    expect(one(item({ priceCents: null }), { kind: "round", to: ".99", dir: "up" }).skipped).toBe("no price");
  });
});

describe("set field", () => {
  it("sets text and numeric fields", () => {
    expect(one(item(), { kind: "set", field: "brand", value: "Bolt" }).fields).toEqual({ brand: "Bolt" });
    expect(one(item(), { kind: "set", field: "category", value: "Cables" }).fields).toEqual({ category: "Cables" });
    expect(one(item(), { kind: "set", field: "defaultVendor", value: "Bolt Co" }).fields).toEqual({ defaultVendor: "Bolt Co" });
    expect(one(item(), { kind: "set", field: "reorderPoint", value: 5 }).fields).toEqual({ reorderPoint: 5 });
    expect(one(item(), { kind: "set", field: "reorderQty", value: 12 }).fields).toEqual({ reorderQty: 12 });
  });
  it("sets active and clears with null", () => {
    expect(one(item(), { kind: "set", field: "active", value: false }).fields).toEqual({ active: false });
    expect(one(item(), { kind: "set", field: "brand", value: null }).fields).toEqual({ brand: null });
  });
  it("applies to every item", () => {
    const out = applyTransform([item({ id: "a" }), item({ id: "b" })], { kind: "set", field: "brand", value: "X" });
    expect(out.map((o) => o.id)).toEqual(["a", "b"]);
    expect(out.every((o) => o.fields.brand === "X")).toBe(true);
  });
});

describe("find & replace", () => {
  const fr = (name: string, extra: Partial<Extract<Transform, { kind: "replace" }>> & { find: string; replace: string }) =>
    one(item({ name }), { kind: "replace", field: "name", ...extra });

  it("replaces every occurrence, case-insensitive by default", () => {
    expect(fr("Blue Widget blue", { find: "blue", replace: "red" }).fields).toEqual({ name: "red Widget red" });
  });
  it("matchCase", () => {
    expect(fr("Blue Widget blue", { find: "blue", replace: "red", matchCase: true }).fields).toEqual({ name: "Blue Widget red" });
  });
  it("is literal, not regex, and replacement has no $ patterns", () => {
    expect(fr("a.b-c", { find: ".", replace: "_" }).fields).toEqual({ name: "a_b-c" });
    expect(fr("x a+b y", { find: "a+b", replace: "$&" }).fields).toEqual({ name: "x $& y" });
    expect(fr("anything", { find: ".*", replace: "z" }).fields).toEqual({});
  });
  it("wholeCell only matches the entire (trimmed) value", () => {
    expect(fr("Widget", { find: "widget", replace: "Gadget", wholeCell: true }).fields).toEqual({ name: "Gadget" });
    expect(fr("Widget Pro", { find: "Widget", replace: "Gadget", wholeCell: true }).fields).toEqual({});
    expect(fr("Widget", { find: "widget", replace: "Gadget", wholeCell: true, matchCase: true }).fields).toEqual({});
  });
  it("no match returns empty fields, not skipped", () => {
    expect(fr("Widget", { find: "zzz", replace: "y" })).toEqual({ id: "i1", fields: {} });
  });
  it("skips when name becomes empty", () => {
    expect(fr("X", { find: "X", replace: "" })).toEqual({ id: "i1", fields: {}, skipped: "name would be empty" });
  });
  it("works on brand, category and modelNumber; empty becomes null; null cells unchanged", () => {
    expect(one(item(), { kind: "replace", field: "brand", find: "Acme", replace: "Bolt" }).fields).toEqual({ brand: "Bolt" });
    expect(one(item(), { kind: "replace", field: "category", find: "Parts", replace: "" }).fields).toEqual({ category: null });
    expect(one(item(), { kind: "replace", field: "modelNumber", find: "M-", replace: "N-" }).fields).toEqual({ modelNumber: "N-1" });
    expect(one(item({ brand: null }), { kind: "replace", field: "brand", find: "a", replace: "b" }).fields).toEqual({});
  });
  it("refuses the sku field", () => {
    expect(() => applyTransform([item()], { kind: "replace", field: "sku", find: "a", replace: "b" } as unknown as Transform)).toThrow();
  });
});

describe("pipeline", () => {
  it("markup -> adjust -> round returns only the final price", () => {
    const out = applyTransform([item({ priceCents: 5000 })], [
      { kind: "markup", pct: 40, basis: "avg" },
      { kind: "adjust", pct: -10 },
      { kind: "round", to: ".99", dir: "up" },
    ]);
    expect(out).toEqual([{ id: "i1", fields: { priceCents: 1299 } }]);
  });
  it("later steps use the previous step's price, not the stored one", () => {
    expect(price(item({ priceCents: 9999 }), [
      { kind: "markup", pct: 40, basis: "avg" },
      { kind: "adjust", amountCents: 100 },
    ])).toBe(1500);
  });
  it("a skip stops the item with that reason", () => {
    const out = one(item({ avgCostCents: 0 }), [
      { kind: "markup", pct: 40, basis: "avg" },
      { kind: "round", to: ".99", dir: "up" },
    ]);
    expect(out).toEqual({ id: "i1", fields: {}, skipped: "no cost" });
  });
  it("keeps flags and merges non-price fields", () => {
    const out = one(item(), [
      { kind: "markup", pct: -50, basis: "avg" },
      { kind: "set", field: "brand", value: "Z" },
    ]);
    expect(out.fields).toEqual({ priceCents: 500, brand: "Z" });
    expect(out.flags).toContain("below_cost");
  });
  it("empty pipeline changes nothing", () => {
    expect(applyTransform([item()], [])).toEqual([{ id: "i1", fields: {} }]);
  });
  it("keeps input order and only integer cents", () => {
    const items = [item({ id: "a", avgCostCents: 333 }), item({ id: "b", avgCostCents: 777 }), item({ id: "c", avgCostCents: 0 })];
    const out = applyTransform(items, [{ kind: "markup", pct: 17.5, basis: "avg" }, { kind: "adjust", pct: 3.3 }]);
    expect(out.map((o) => o.id)).toEqual(["a", "b", "c"]);
    for (const o of out) if (o.fields.priceCents !== undefined) expect(Number.isInteger(o.fields.priceCents)).toBe(true);
    expect(out[2]!.skipped).toBe("no cost");
  });
});
