/**
 * Contract for packages/domain/src/catalogCsv.ts (builder implements to exactly this).
 *
 *   export const CATALOG_COLUMNS: readonly [ ...22 names, in plan order ];
 *   export type CatalogColumn = (typeof CATALOG_COLUMNS)[number];
 *   // Display-ready row handed to catalogToCsv: keyed by column, strings/numbers/null.
 *   // Missing keys and null both export as an empty cell. Numbers are written as given
 *   // (already formatted by the caller where needed) and are never formula-guarded.
 *   export type CatalogCsvRow = Partial<Record<CatalogColumn, string | number | null>>;
 *
 *   normalizeHeader(h: string): string
 *   catalogToCsv(rows: CatalogCsvRow[]): string        // "﻿" + header + CRLF-joined rows, trailing CRLF
 *   catalogFromCsv(text: string): CatalogParse
 *   unguardCell(s: string): string
 *
 *   type CatalogParse = {
 *     rows: { row: number; fields: Record<string, string>; raw: Record<string, string> }[];
 *     ignoredColumns: string[];  // canonical names of read-only columns present: avg_cost, on_hand
 *     unknownColumns: string[];  // original (trimmed) headers that are neither known nor ignored
 *   };
 *   - Known columns = CATALOG_COLUMNS + create extras (barcode, pack_qty, cost, vendor_sku,
 *     weight_kg, length_cm, width_cm, height_cm). Keys are canonical (normalizeHeader + alias).
 *   - fields: unguarded, trimmed strings ("" for blank) for known, non-ignored columns only.
 *   - raw: the cell text exactly as in the file (still guarded), same key set as fields.
 *   - row: 1-based spreadsheet row. Header = 1, first data record = 2. A fully blank record is
 *     skipped but still occupies its row number. A quoted newline does not add a row.
 *   - A leading BOM is ignored. Missing trailing cells read as "".
 */
import { describe, expect, it } from "vitest";
import {
  CATALOG_COLUMNS,
  catalogFromCsv,
  catalogToCsv,
  normalizeHeader,
  unguardCell,
} from "../src/catalogCsv";

const BOM = "﻿";

describe("CATALOG_COLUMNS", () => {
  it("is the 22 plan columns in order", () => {
    expect([...CATALOG_COLUMNS]).toEqual([
      "id", "sku", "name", "brand", "category", "model_number", "serial_number",
      "weight_lb", "length_in", "width_in", "height_in", "vendor", "reorder_point",
      "reorder_qty", "price", "active", "tracking", "condition", "avg_cost", "on_hand",
      "row_hash", "company",
    ]);
    expect(CATALOG_COLUMNS).toHaveLength(22);
  });
});

describe("normalizeHeader", () => {
  it("trims, lowercases, and turns spaces and dashes into underscores", () => {
    expect(normalizeHeader("  Model Number ")).toBe("model_number");
    expect(normalizeHeader("Model-Number")).toBe("model_number");
    expect(normalizeHeader("ROW HASH")).toBe("row_hash");
    expect(normalizeHeader("Avg Cost")).toBe("avg_cost");
    expect(normalizeHeader("On Hand")).toBe("on_hand");
  });

  it("maps aliases", () => {
    expect(normalizeHeader("SKU")).toBe("sku");
    expect(normalizeHeader("Weight (lb)")).toBe("weight_lb");
    expect(normalizeHeader("Length (in)")).toBe("length_in");
    expect(normalizeHeader("Width (in)")).toBe("width_in");
    expect(normalizeHeader("Height (in)")).toBe("height_in");
  });

  it("leaves already-canonical names alone", () => {
    for (const c of CATALOG_COLUMNS) expect(normalizeHeader(c)).toBe(c);
  });
});

describe("unguardCell", () => {
  it("strips a leading ' only before = + - @", () => {
    expect(unguardCell("'-X1")).toBe("-X1");
    expect(unguardCell("'=SUM")).toBe("=SUM");
    expect(unguardCell("'+1")).toBe("+1");
    expect(unguardCell("'@home")).toBe("@home");
    expect(unguardCell("'hello")).toBe("'hello");
    expect(unguardCell("'")).toBe("'");
  });

  it("unwraps =\"...\" text cells", () => {
    expect(unguardCell('="00123"')).toBe("00123");
  });

  it("leaves plain text alone", () => {
    expect(unguardCell("W-1")).toBe("W-1");
    expect(unguardCell("")).toBe("");
  });
});

describe("catalogToCsv", () => {
  it("starts with a BOM, then the header row, and uses CRLF with a trailing CRLF", () => {
    const out = catalogToCsv([{ id: "i1", sku: "W-1", name: "Widget", price: "9.99" }]);
    expect(out.startsWith(BOM)).toBe(true);
    const lines = out.slice(1).split("\r\n");
    expect(lines[0]).toBe(CATALOG_COLUMNS.join(","));
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe("");
    expect(lines[1]!.split(",")).toHaveLength(22);
    expect(lines[1]!.startsWith("i1,W-1,Widget,")).toBe(true);
    expect(out.slice(1)).not.toMatch(/(^|[^\r])\n/);
  });

  it("writes header only for no rows", () => {
    expect(catalogToCsv([])).toBe(BOM + CATALOG_COLUMNS.join(",") + "\r\n");
  });

  it("formula-guards text starting with = + - @ (same rule as apps/web/src/lib/csv.ts)", () => {
    const out = catalogToCsv([
      { sku: "-X1", name: "=SUM(A1)", brand: "+1", category: "@home" },
    ]);
    const cells = out.slice(1).split("\r\n")[1]!.split(",");
    expect(cells[1]).toBe("'-X1");
    expect(cells[2]).toBe("'=SUM(A1)");
    expect(cells[3]).toBe("'+1");
    expect(cells[4]).toBe("'@home");
  });

  it("does not guard numbers, including negative ones", () => {
    const out = catalogToCsv([{ reorder_point: -3, price: 12.5 }]);
    const cells = out.slice(1).split("\r\n")[1]!.split(",");
    expect(cells[CATALOG_COLUMNS.indexOf("reorder_point")]).toBe("-3");
    expect(cells[CATALOG_COLUMNS.indexOf("price")]).toBe("12.5");
  });

  it("quotes cells with commas, quotes and newlines; null and missing are empty", () => {
    const out = catalogToCsv([{ name: 'He said "hi", ok\nbye', brand: null }]);
    expect(out).toContain('"He said ""hi"", ok\nbye"');
    expect(out.slice(1).split("\r\n")[1]).toMatch(/^,,"He said/);
  });
});

describe("catalogFromCsv", () => {
  it("numbers rows as spreadsheet rows (header 1, first data row 2)", () => {
    const r = catalogFromCsv("sku,name\r\nA,Alpha\r\nB,Beta\r\n");
    expect(r.rows.map((x) => x.row)).toEqual([2, 3]);
    expect(r.rows[0]!.fields).toEqual({ sku: "A", name: "Alpha" });
  });

  it("skips blank lines but they still occupy a row number", () => {
    const r = catalogFromCsv("sku,name\n\nA,Alpha\n\n\nB,Beta\n");
    expect(r.rows.map((x) => [x.row, x.fields.sku])).toEqual([[3, "A"], [6, "B"]]);
  });

  it("returns no rows for a header-only file, with or without BOM", () => {
    expect(catalogFromCsv(CATALOG_COLUMNS.join(",") + "\r\n").rows).toEqual([]);
    const withBom = catalogFromCsv(BOM + "sku,name\r\n");
    expect(withBom.rows).toEqual([]);
    expect(withBom.unknownColumns).toEqual([]);
  });

  it("ignores a leading BOM on the first header", () => {
    const r = catalogFromCsv(BOM + "id,sku\r\ni1,A\r\n");
    expect(r.rows[0]!.fields).toEqual({ id: "i1", sku: "A" });
  });

  it("normalizes headers and aliases, and trims cell values", () => {
    const r = catalogFromCsv("SKU,Weight (lb),Model Number\n  A-1 , 2.5 ,MN\n");
    expect(r.rows[0]!.fields).toEqual({ sku: "A-1", weight_lb: "2.5", model_number: "MN" });
  });

  it("reports read-only columns as ignored and drops them from fields", () => {
    const r = catalogFromCsv("id,sku,avg_cost,on_hand,tracking\ni1,A,4.00,7,none\n");
    expect(r.ignoredColumns.sort()).toEqual(["avg_cost", "on_hand"]);
    expect(r.rows[0]!.fields).toEqual({ id: "i1", sku: "A", tracking: "none" });
    expect(r.unknownColumns).toEqual([]);
  });

  it("reports unknown columns by original header and drops them from fields", () => {
    const r = catalogFromCsv("sku,My Notes,price\nA,hi,1.00\n");
    expect(r.unknownColumns).toEqual(["My Notes"]);
    expect(r.rows[0]!.fields).toEqual({ sku: "A", price: "1.00" });
  });

  it("accepts the create-row extras and metric columns", () => {
    const r = catalogFromCsv("sku,barcode,pack_qty,cost,vendor_sku,weight_kg,length_cm\nA,0123,6,3.50,V1,1.2,30\n");
    expect(r.unknownColumns).toEqual([]);
    expect(r.rows[0]!.fields).toEqual({
      sku: "A", barcode: "0123", pack_qty: "6", cost: "3.50", vendor_sku: "V1",
      weight_kg: "1.2", length_cm: "30",
    });
  });

  it("unguards fields but keeps the raw cell", () => {
    const r = catalogFromCsv("sku,name\n'-X1,'=SUM\n");
    expect(r.rows[0]!.fields).toEqual({ sku: "-X1", name: "=SUM" });
    expect(r.rows[0]!.raw).toEqual({ sku: "'-X1", name: "'=SUM" });
  });

  it("treats short rows as blank cells", () => {
    const r = catalogFromCsv("sku,name,brand\nA,Alpha\n");
    expect(r.rows[0]!.fields).toEqual({ sku: "A", name: "Alpha", brand: "" });
  });

  it("keeps a quoted newline inside one row", () => {
    const r = catalogFromCsv('sku,name\r\nA,"line 1\nline 2"\r\nB,Beta\r\n');
    expect(r.rows.map((x) => x.row)).toEqual([2, 3]);
    expect(r.rows[0]!.fields.name).toBe("line 1\nline 2");
  });
});

describe("round trip", () => {
  const rows = [
    {
      id: "item_1", sku: "-X1", name: "=SUM", brand: "Acme, Inc.", category: 'The "Best"',
      model_number: "M-1", serial_number: null, weight_lb: "5.512", length_in: "10.000",
      vendor: "Bolt Co", reorder_point: 3, reorder_qty: 12, price: "19.99", active: "yes",
      tracking: "none", condition: "new", avg_cost: "10.00", on_hand: 4, row_hash: "abc123",
      company: "main",
    },
    { id: "item_2", sku: "+PLUS", name: "multi\nline", brand: "@at", price: "0.50", company: "main" },
    { id: "item_3", sku: "W-3", name: "Plain", company: "main" },
  ];

  it("gives back the same values", () => {
    const parsed = catalogFromCsv(catalogToCsv(rows));
    expect(parsed.rows.map((r) => r.row)).toEqual([2, 3, 4]);
    expect(parsed.ignoredColumns.sort()).toEqual(["avg_cost", "on_hand"]);
    expect(parsed.unknownColumns).toEqual([]);
    rows.forEach((src, i) => {
      for (const [k, v] of Object.entries(src)) {
        if (k === "avg_cost" || k === "on_hand") continue;
        expect(parsed.rows[i]!.fields[k]).toBe(v == null ? "" : String(v));
      }
    });
  });

  it("round-trips a guarded SKU and an =SUM name through the file", () => {
    const text = catalogToCsv(rows);
    expect(text).toContain(",'-X1,");
    expect(text).toContain(",'=SUM,");
    const first = catalogFromCsv(text).rows[0]!;
    expect(first.fields.sku).toBe("-X1");
    expect(first.fields.name).toBe("=SUM");
    expect(first.raw.sku).toBe("'-X1");
  });
});
