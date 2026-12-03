import { describe, expect, it } from "vitest";
import { computeTotals, type TotalSpec } from "../src/components/TableTotals";

/** Contract C6: computeTotals. */
type R = { qty?: number | null; cents?: number | null };
const rows: R[] = [{ qty: 2, cents: 1000 }, { qty: 3, cents: 2550 }, { qty: null, cents: undefined }, { qty: NaN, cents: 5 }];
const one = (spec: Omit<TotalSpec<R>, "key" | "label">, data: R[] = rows) =>
  computeTotals(data, [{ key: "k", label: "L", ...spec }])[0]!;

describe("computeTotals", () => {
  it("returns one result per spec with its key and label", () => {
    const out = computeTotals(rows, [
      { key: "a", label: "Units", kind: "sum", value: (r) => r.qty },
      { key: "b", label: "Rows", kind: "count" },
    ]);
    expect(out.map((o) => [o.key, o.label])).toEqual([["a", "Units"], ["b", "Rows"]]);
  });

  it("sum skips null, undefined and NaN", () => {
    expect(one({ kind: "sum", value: (r) => r.qty })).toMatchObject({ value: 5, text: "5" });
  });

  it("sum of nothing is 0", () => {
    expect(one({ kind: "sum", value: (r) => r.qty }, [])).toMatchObject({ value: 0 });
    expect(one({ kind: "sum", value: (r) => r.qty }, [{ qty: null }, { qty: NaN }])).toMatchObject({ value: 0 });
  });

  it("avg skips missing values and is not rounded in value", () => {
    const r = one({ kind: "avg", value: (x) => x.qty }, [{ qty: 1 }, { qty: 2 }, { qty: 2 }, { qty: null }]);
    expect(r.value).toBeCloseTo(5 / 3, 10);
    expect(r.text).toBe("1.67");
  });

  it("avg of nothing is null with an em dash", () => {
    expect(one({ kind: "avg", value: (x) => x.qty }, [])).toMatchObject({ value: null, text: "—" });
    expect(one({ kind: "avg", value: (x) => x.qty }, [{ qty: null }])).toMatchObject({ value: null, text: "—" });
  });

  it("count with a value fn counts rows whose value is not null or undefined", () => {
    expect(one({ kind: "count", value: (r) => r.cents }).value).toBe(3);
  });

  it("count without a value fn counts every row", () => {
    expect(one({ kind: "count" }).value).toBe(4);
    expect(one({ kind: "count" }, []).value).toBe(0);
  });

  it("money: cents in, dollars out with grouping and 2 decimals", () => {
    expect(one({ kind: "sum", format: "money", value: (r) => r.cents })).toMatchObject({ value: 3555, text: "$35.55" });
    expect(one({ kind: "sum", format: "money", value: (r) => r.cents }, [{ cents: 123456 }])).toMatchObject({ text: "$1,234.56" });
    expect(one({ kind: "sum", format: "money", value: (r) => r.cents }, [])).toMatchObject({ value: 0, text: "$0.00" });
  });

  it("money: negative is -$12.00", () => {
    expect(one({ kind: "sum", format: "money", value: (r) => r.cents }, [{ cents: -1200 }]).text).toBe("-$12.00");
  });

  it("money avg: value unrounded, text rounded to cents", () => {
    const r = one({ kind: "avg", format: "money", value: (x) => x.cents }, [{ cents: 100 }, { cents: 101 }, { cents: 101 }]);
    expect(r.value).toBeCloseTo(100.6666667, 5);
    expect(r.text).toBe("$1.01");
  });

  it("number: en-US with at most 2 decimals", () => {
    expect(one({ kind: "sum", format: "number", value: (r) => r.qty }, [{ qty: 1234.5 }]).text).toBe("1,234.5");
    expect(one({ kind: "sum", format: "number", value: (r) => r.qty }, [{ qty: 1000000 }]).text).toBe("1,000,000");
    expect(one({ kind: "sum", format: "number", value: (r) => r.qty }, [{ qty: 0.126 }]).text).toBe("0.13");
  });

  it("count text is a plain number", () => {
    expect(one({ kind: "count" }, Array.from({ length: 1234 }, () => ({}))).text).toBe("1,234");
  });
});
