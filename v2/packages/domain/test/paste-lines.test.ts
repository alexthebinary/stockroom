import { describe, expect, it } from "vitest";
import { matchPasteLines, parsePasteLines, type PasteLine } from "../src/paste";

describe("parsePasteLines: delimiter and quoting", () => {
  it("reads comma-separated rows without a header", () => {
    const r = parsePasteLines("A-1,2,$1.50\nB-2,5,3", "price");
    expect(r.problems).toEqual([]);
    expect(r.notes).toEqual([]);
    expect(r.lines).toEqual([
      { row: 1, sku: "A-1", qty: 2, amountCents: 150 },
      { row: 2, sku: "B-2", qty: 5, amountCents: 300 },
    ]);
  });

  it("reads tab-separated rows", () => {
    const r = parsePasteLines("A-1\t2\t4.25\nB-2\t5\t", "cost");
    expect(r.lines).toEqual([
      { row: 1, sku: "A-1", qty: 2, amountCents: 425 },
      { row: 2, sku: "B-2", qty: 5, amountCents: null },
    ]);
  });

  it("uses tab when any non-blank line has a tab, so commas stay inside cells", () => {
    const r = parsePasteLines("A-1\t1,200\t$1,000.50\nB-2\t3\t2", "price");
    expect(r.problems).toEqual([]);
    expect(r.lines[0]).toEqual({ row: 1, sku: "A-1", qty: 1200, amountCents: 100050 });
    expect(r.lines[1]).toEqual({ row: 2, sku: "B-2", qty: 3, amountCents: 200 });
  });

  it("handles quoted cells containing commas", () => {
    const r = parsePasteLines('"A,1",2,5', "price");
    expect(r.lines).toEqual([{ row: 1, sku: "A,1", qty: 2, amountCents: 500 }]);
  });

  it('treats "" inside a quoted cell as a literal quote', () => {
    const r = parsePasteLines('"A ""big"" one",2,5', "price");
    expect(r.lines[0]?.sku).toBe('A "big" one');
  });

  it("accepts thousands commas in qty when quoted in a comma file", () => {
    const r = parsePasteLines('A-1,"1,200",2', "cost");
    expect(r.problems).toEqual([]);
    expect(r.lines[0]?.qty).toBe(1200);
  });

  it("trims cells", () => {
    const r = parsePasteLines("  A-1 ,  2 ,  $3.00 ", "price");
    expect(r.lines).toEqual([{ row: 1, sku: "A-1", qty: 2, amountCents: 300 }]);
  });

  it("accepts CRLF line endings", () => {
    const r = parsePasteLines("A-1,2,1\r\nB-2,3,2\r\n", "price");
    expect(r.problems).toEqual([]);
    expect(r.lines.map((l) => l.sku)).toEqual(["A-1", "B-2"]);
  });

  it("returns nothing for empty or blank input", () => {
    expect(parsePasteLines("", "price")).toEqual({ lines: [], problems: [], notes: [] });
    expect(parsePasteLines("\n  \n\n", "count")).toEqual({ lines: [], problems: [], notes: [] });
  });
});

describe("parsePasteLines: header detection and row numbers", () => {
  it("detects a header and numbers it row 1", () => {
    const r = parsePasteLines("SKU,Qty,Price\nA-1,2,1.00", "price");
    expect(r.lines).toEqual([{ row: 2, sku: "A-1", qty: 2, amountCents: 100 }]);
  });

  it("recognizes sku aliases (Item Code, Part Number, item, code, part)", () => {
    for (const h of ["Item Code", "Part Number", "item", "code", "part", "Item_Code"]) {
      const r = parsePasteLines(`${h},qty\nA-1,2`, "cost");
      expect(r.problems, h).toEqual([]);
      expect(r.lines, h).toEqual([{ row: 2, sku: "A-1", qty: 2, amountCents: null }]);
    }
  });

  it("recognizes qty aliases (Quantity, Count, Counted, Counted Qty)", () => {
    for (const h of ["Quantity", "Count", "Counted", "Counted Qty"]) {
      const r = parsePasteLines(`sku,${h}\nA-1,7`, "count");
      expect(r.problems, h).toEqual([]);
      expect(r.lines, h).toEqual([{ row: 2, sku: "A-1", qty: 7, amountCents: null }]);
    }
  });

  it("recognizes amount aliases (Unit Price, Cost, Unit Cost, Amount, Rate)", () => {
    for (const h of ["Unit Price", "Cost", "Unit Cost", "Amount", "Rate", "Price"]) {
      const r = parsePasteLines(`sku,qty,${h}\nA-1,2,$2.50`, "price");
      expect(r.problems, h).toEqual([]);
      expect(r.lines, h).toEqual([{ row: 2, sku: "A-1", qty: 2, amountCents: 250 }]);
    }
  });

  it("maps columns by header name, not position", () => {
    const r = parsePasteLines("Unit Cost,Counted Qty,Item Code\n1.25,4,A-1", "cost");
    expect(r.lines).toEqual([{ row: 2, sku: "A-1", qty: 4, amountCents: 125 }]);
  });

  it("works with a tab-separated header", () => {
    const r = parsePasteLines("SKU\tQty\tCost\nA-1\t3\t2", "cost");
    expect(r.lines).toEqual([{ row: 2, sku: "A-1", qty: 3, amountCents: 200 }]);
  });

  it("reports No SKU column when a header has no sku column", () => {
    const r = parsePasteLines("Qty,Price\n2,1.00", "price");
    expect(r.lines).toEqual([]);
    expect(r.problems).toEqual([{ row: 1, message: "No SKU column" }]);
  });

  it("treats a headerless first row as data (column 1 sku, 2 qty, 3 amount)", () => {
    const r = parsePasteLines("A-1,2,1.00", "price");
    expect(r.lines).toEqual([{ row: 1, sku: "A-1", qty: 2, amountCents: 100 }]);
  });

  it("counts blank lines in row numbers and skips a leading blank before the header", () => {
    const r = parsePasteLines("\nsku,qty\nA-1,1\n\nB-2,2", "cost");
    expect(r.lines.map((l) => [l.sku, l.row])).toEqual([
      ["A-1", 3],
      ["B-2", 5],
    ]);
  });

  it("counts blank lines in row numbers without a header", () => {
    const r = parsePasteLines("A-1,1\n\n\nB-2,2", "cost");
    expect(r.lines.map((l) => l.row)).toEqual([1, 4]);
  });
});

describe("parsePasteLines: problems", () => {
  it("rejects bad quantities for price and cost with the exact message", () => {
    for (const kind of ["price", "cost"] as const) {
      const r = parsePasteLines("A-1,0\nB-2,-1\nC-3,1.5\nD-4,abc", kind);
      expect(r.lines).toEqual([]);
      expect(r.problems).toEqual([1, 2, 3, 4].map((row) => ({ row, message: "Quantity must be a whole number of 1 or more" })));
    }
  });

  it("allows 0 for count and rejects bad counts with the exact message", () => {
    const r = parsePasteLines("A-1,0\nB-2,-1\nC-3,1.5\nD-4,x", "count");
    expect(r.lines).toEqual([{ row: 1, sku: "A-1", qty: 0, amountCents: null }]);
    expect(r.problems).toEqual([2, 3, 4].map((row) => ({ row, message: "Count must be a whole number of 0 or more" })));
  });

  it("reports Missing quantity", () => {
    const r = parsePasteLines("A-1,,2\nB-2", "price");
    expect(r.lines).toEqual([]);
    expect(r.problems).toEqual([
      { row: 1, message: "Missing quantity" },
      { row: 2, message: "Missing quantity" },
    ]);
  });

  it("reports Missing SKU when other cells are filled", () => {
    const r = parsePasteLines(",2,1.00\nA-1,1,1", "price");
    expect(r.problems).toEqual([{ row: 1, message: "Missing SKU" }]);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]?.sku).toBe("A-1");
  });

  it("reports Price is not a number for kind price", () => {
    const r = parsePasteLines("A-1,1,abc", "price");
    expect(r.lines).toEqual([]);
    expect(r.problems).toEqual([{ row: 1, message: "Price is not a number" }]);
  });

  it("reports Cost is not a number for kind cost", () => {
    const r = parsePasteLines("A-1,1,1.234", "cost");
    expect(r.lines).toEqual([]);
    expect(r.problems).toEqual([{ row: 1, message: "Cost is not a number" }]);
  });

  it("keeps good rows and reports problems with their row numbers", () => {
    const r = parsePasteLines("sku,qty,price\nA-1,1,1\nB-2,0,1\nC-3,2,1", "price");
    expect(r.lines.map((l) => l.row)).toEqual([2, 4]);
    expect(r.problems).toEqual([{ row: 3, message: "Quantity must be a whole number of 1 or more" }]);
  });

  it("blank amount gives null for price and cost", () => {
    expect(parsePasteLines("A-1,1,", "price").lines[0]?.amountCents).toBeNull();
    expect(parsePasteLines("A-1,1", "cost").lines[0]?.amountCents).toBeNull();
  });
});

describe("parsePasteLines: kind count ignores the amount column", () => {
  it("always gives null amount, even when unparseable", () => {
    const r = parsePasteLines("A-1,3,12.50\nB-2,0,nonsense", "count");
    expect(r.problems).toEqual([]);
    expect(r.lines).toEqual([
      { row: 1, sku: "A-1", qty: 3, amountCents: null },
      { row: 2, sku: "B-2", qty: 0, amountCents: null },
    ]);
  });

  it("ignores a header amount column too", () => {
    const r = parsePasteLines("sku,counted,cost\nA-1,4,9.99", "count");
    expect(r.lines).toEqual([{ row: 2, sku: "A-1", qty: 4, amountCents: null }]);
  });
});

describe("parsePasteLines: duplicate SKUs", () => {
  it("merges case-insensitively into the first occurrence with the exact note", () => {
    const r = parsePasteLines("Abc-1,2,1.00\nABC-1,3,2.00\nabc-1,5,3.00", "price");
    expect(r.lines).toEqual([{ row: 1, sku: "Abc-1", qty: 10, amountCents: 100 }]);
    expect(r.notes).toEqual(["SKU Abc-1 appears 3 times; quantities were added together"]);
  });

  it("takes the first non-null amount", () => {
    const r = parsePasteLines("A-1,1,\nA-1,2,4.00\nA-1,3,9.00", "cost");
    expect(r.lines).toEqual([{ row: 1, sku: "A-1", qty: 6, amountCents: 400 }]);
  });

  it("writes one note per duplicated SKU and none for unique ones", () => {
    const r = parsePasteLines("A-1,1\nB-2,1\nA-1,1\nB-2,1\nC-3,1", "cost");
    expect(r.lines.map((l) => l.sku)).toEqual(["A-1", "B-2", "C-3"]);
    expect(r.notes).toEqual([
      "SKU A-1 appears 2 times; quantities were added together",
      "SKU B-2 appears 2 times; quantities were added together",
    ]);
  });

  it("sums counts for duplicates, including zero", () => {
    const r = parsePasteLines("A-1,0\nA-1,4", "count");
    expect(r.lines).toEqual([{ row: 1, sku: "A-1", qty: 4, amountCents: null }]);
  });
});

describe("parsePasteLines: row cap", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => `S-${i + 1},1`).join("\n");

  it("accepts exactly 1,000 data rows", () => {
    const r = parsePasteLines(rows(1000), "cost");
    expect(r.problems).toEqual([]);
    expect(r.lines).toHaveLength(1000);
  });

  it("rejects 1,001 data rows with a single row-0 problem", () => {
    const r = parsePasteLines(rows(1001), "cost");
    expect(r.lines).toEqual([]);
    expect(r.problems).toEqual([{ row: 0, message: "Paste at most 1,000 lines" }]);
  });

  it("does not count the header toward the cap", () => {
    const r = parsePasteLines("sku,qty\n" + rows(1000), "cost");
    expect(r.problems).toEqual([]);
    expect(r.lines).toHaveLength(1000);
  });
});

describe("matchPasteLines", () => {
  type Item = { sku: string; barcode?: string | null; id: number };
  const line = (row: number, sku: string, qty = 1): PasteLine => ({ row, sku, qty, amountCents: null });
  const items: Item[] = [
    { id: 1, sku: "AAA-1", barcode: "111" },
    { id: 2, sku: "BBB-2", barcode: null },
    { id: 3, sku: "CCC-3" },
  ];

  it("matches sku case-insensitively and trimmed, attaching the item", () => {
    const r = matchPasteLines([line(1, " aaa-1 ", 4)], items);
    expect(r.unknown).toEqual([]);
    expect(r.matched).toEqual([{ row: 1, sku: " aaa-1 ", qty: 4, amountCents: null, item: items[0] }]);
  });

  it("falls back to barcode", () => {
    const r = matchPasteLines([line(1, "111")], items);
    expect(r.matched[0]?.item).toBe(items[0]);
  });

  it("prefers sku over another item's barcode", () => {
    const list: Item[] = [
      { id: 1, sku: "X", barcode: "999" },
      { id: 2, sku: "999", barcode: null },
    ];
    expect(matchPasteLines([line(1, "999")], list).matched[0]?.item.id).toBe(2);
  });

  it("lists unmatched lines in unknown", () => {
    const r = matchPasteLines([line(1, "NOPE"), line(2, "bbb-2")], items);
    expect(r.unknown.map((l) => l.sku)).toEqual(["NOPE"]);
    expect(r.matched.map((m) => m.item.id)).toEqual([2]);
  });

  it("keeps input order in both lists", () => {
    const r = matchPasteLines([line(1, "CCC-3"), line(2, "zzz"), line(3, "AAA-1"), line(4, "yyy"), line(5, "BBB-2")], items);
    expect(r.matched.map((m) => m.item.id)).toEqual([3, 1, 2]);
    expect(r.unknown.map((l) => l.sku)).toEqual(["zzz", "yyy"]);
  });

  it("handles empty input", () => {
    expect(matchPasteLines([], items)).toEqual({ matched: [], unknown: [] });
  });
});
