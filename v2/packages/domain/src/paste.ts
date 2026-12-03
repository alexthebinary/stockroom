/**
 * Pasted spreadsheet rows for prices, costs, and counts. Excel is the source:
 * a header is optional, tabs win over commas, and row numbers match the lines
 * a person sees in the box.
 */

import { normalizeHeader } from "./catalogCsv";
import { parseUsd } from "./money";

export type PasteKind = "price" | "cost" | "count";
export type PasteLine = { row: number; sku: string; qty: number; amountCents: number | null };
export type PasteProblem = { row: number; message: string };
export type PasteParse = { lines: PasteLine[]; problems: PasteProblem[]; notes: string[] };

export type PasteMatch<I> = { matched: (PasteLine & { item: I })[]; unknown: PasteLine[] };

const SKU_HEADERS = new Set(["sku", "item", "code", "item_code", "part", "part_number"]);
const QTY_HEADERS = new Set(["qty", "quantity", "count", "counted", "counted_qty"]);
const AMOUNT_HEADERS = new Set(["price", "unit_price", "cost", "unit_cost", "amount", "rate"]);

const QTY_MESSAGE = "Quantity must be a whole number of 1 or more";
const COUNT_MESSAGE = "Count must be a whole number of 0 or more";
const ROW_CAP = 1000;

type Columns = { sku: number; qty: number | null; amount: number | null };

function splitLines(text: string): string[] {
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      lines.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  lines.push(current);
  return lines;
}

/** One physical line. Quotes wrap a cell; a doubled quote is a literal quote. */
function splitCells(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells;
}

function headerColumns(cells: string[]): Columns | null {
  const names = cells.map((cell) => normalizeHeader(cell));
  const known = names.some((name) => SKU_HEADERS.has(name) || QTY_HEADERS.has(name) || AMOUNT_HEADERS.has(name));
  if (!known) return null;
  const at = (set: Set<string>) => {
    const index = names.findIndex((name) => set.has(name));
    return index === -1 ? null : index;
  };
  return { sku: at(SKU_HEADERS) ?? -1, qty: at(QTY_HEADERS), amount: at(AMOUNT_HEADERS) };
}

function qtyMessage(kind: PasteKind): string {
  return kind === "count" ? COUNT_MESSAGE : QTY_MESSAGE;
}

function parseQty(raw: string | undefined, kind: PasteKind): { ok: true; qty: number } | { ok: false; message: string } {
  if (raw == null || raw.trim() === "") return { ok: false, message: "Missing quantity" };
  const cleaned = raw.trim().replace(/,/g, "");
  if (!/^\d+$/.test(cleaned)) return { ok: false, message: qtyMessage(kind) };
  const qty = Number(cleaned);
  if (!Number.isSafeInteger(qty) || (kind !== "count" && qty < 1)) return { ok: false, message: qtyMessage(kind) };
  return { ok: true, qty };
}

function parseAmount(raw: string | undefined, kind: PasteKind): { ok: true; cents: number | null } | { ok: false; message: string } {
  if (kind === "count") return { ok: true, cents: null };
  if (raw == null || raw.trim() === "") return { ok: true, cents: null };
  const cents = parseUsd(raw);
  if (cents == null) return { ok: false, message: kind === "price" ? "Price is not a number" : "Cost is not a number" };
  return { ok: true, cents };
}

function readRow(cells: string[], columns: Columns, kind: PasteKind, row: number): { line?: PasteLine; problem?: PasteProblem } {
  const sku = (cells[columns.sku] ?? "").trim();
  if (sku === "") {
    const filled = cells.some((cell, index) => index !== columns.sku && cell.trim() !== "");
    return filled ? { problem: { row, message: "Missing SKU" } } : {};
  }
  const qty = parseQty(columns.qty == null ? undefined : cells[columns.qty], kind);
  if (!qty.ok) return { problem: { row, message: qty.message } };
  const amount = parseAmount(columns.amount == null ? undefined : cells[columns.amount], kind);
  if (!amount.ok) return { problem: { row, message: amount.message } };
  return { line: { row, sku, qty: qty.qty, amountCents: amount.cents } };
}

export function parsePasteLines(text: string, kind: PasteKind): PasteParse {
  const empty: PasteParse = { lines: [], problems: [], notes: [] };
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const physical = splitLines(text);
  const delimiter = physical.some((line) => line.trim() !== "" && line.includes("\t")) ? "\t" : ",";
  const located = physical.flatMap((line, index) => {
    if (line.trim() === "") return [];
    return [{ row: index + 1, cells: splitCells(line, delimiter).map((cell) => cell.trim()) }];
  });
  if (located.length === 0) return empty;

  const header = headerColumns(located[0]!.cells);
  const columns: Columns = header ?? { sku: 0, qty: 1, amount: 2 };
  if (header && header.sku < 0) return { lines: [], problems: [{ row: located[0]!.row, message: "No SKU column" }], notes: [] };

  const data = header ? located.slice(1) : located;
  if (data.length > ROW_CAP) return { lines: [], problems: [{ row: 0, message: "Paste at most 1,000 lines" }], notes: [] };

  const problems: PasteProblem[] = [];
  const accepted: PasteLine[] = [];
  for (const record of data) {
    const result = readRow(record.cells, columns, kind, record.row);
    if (result.problem) problems.push(result.problem);
    else if (result.line) accepted.push(result.line);
  }

  const grouped = new Map<string, { line: PasteLine; count: number }>();
  const order: string[] = [];
  for (const line of accepted) {
    const key = line.sku.trim().toLowerCase();
    const found = grouped.get(key);
    if (!found) {
      grouped.set(key, { line: { ...line }, count: 1 });
      order.push(key);
      continue;
    }
    found.count += 1;
    found.line = { ...found.line, qty: found.line.qty + line.qty, amountCents: found.line.amountCents ?? line.amountCents };
  }

  const lines: PasteLine[] = [];
  const notes: string[] = [];
  for (const key of order) {
    const found = grouped.get(key);
    if (!found) continue;
    lines.push(found.line);
    if (found.count > 1) notes.push(`SKU ${found.line.sku} appears ${found.count} times; quantities were added together`);
  }
  return { lines, problems, notes };
}

function matchKey(value: string): string {
  return value.trim().toLowerCase();
}

export function matchPasteLines<I extends { sku: string; barcode?: string | null }>(lines: PasteLine[], items: I[]): PasteMatch<I> {
  const bySku = new Map<string, I>();
  for (const item of items) {
    const key = matchKey(item.sku);
    if (!bySku.has(key)) bySku.set(key, item);
  }
  const byBarcode = new Map<string, I>();
  for (const item of items) {
    const barcode = item.barcode;
    if (barcode == null || barcode.trim() === "") continue;
    const key = matchKey(barcode);
    if (!byBarcode.has(key)) byBarcode.set(key, item);
  }

  const matched: PasteMatch<I>["matched"] = [];
  const unknown: PasteLine[] = [];
  for (const line of lines) {
    const key = matchKey(line.sku);
    const item = bySku.get(key) ?? byBarcode.get(key);
    if (item) matched.push({ ...line, item });
    else unknown.push(line);
  }
  return { matched, unknown };
}
