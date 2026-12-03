/**
 * Catalog CSV round-trip. Excel is the editor: we write a file it will open,
 * and read back the file it saves, including the cells it would have executed
 * as formulas. Row numbers are spreadsheet rows so a later error can point at
 * the line a person sees.
 */

export const CATALOG_COLUMNS = [
  "id", "sku", "name", "brand", "category", "model_number", "serial_number",
  "weight_lb", "length_in", "width_in", "height_in", "vendor", "reorder_point",
  "reorder_qty", "price", "active", "tracking", "condition", "avg_cost", "on_hand",
  "row_hash", "company",
] as const;

export type CatalogColumn = (typeof CATALOG_COLUMNS)[number];

/** Display-ready row. Missing keys and null both export as an empty cell. */
export type CatalogCsvRow = Partial<Record<CatalogColumn, string | number | null>>;

/** Accepted on create rows (no id) in addition to the export columns. */
const CREATE_EXTRAS = [
  "barcode", "pack_qty", "cost", "vendor_sku",
  "weight_kg", "length_cm", "width_cm", "height_cm",
] as const;

const KNOWN = new Set<string>([...CATALOG_COLUMNS, ...CREATE_EXTRAS]);

/** Always dropped from fields. Tracking and condition stay; the batch layer checks those. */
const IGNORED = new Set(["avg_cost", "on_hand"]);

const BOM = "\uFEFF";

export type CatalogParse = {
  rows: { row: number; fields: Record<string, string>; raw: Record<string, string> }[];
  ignoredColumns: string[];
  unknownColumns: string[];
};

/** Trim, lowercase, spaces and dashes to underscores, then "(lb)"-style unit aliases. */
export function normalizeHeader(h: string): string {
  let s = h.trim().toLowerCase();
  s = s.replace(/\s*\(([^)]*)\)/g, (_m, inner: string) => {
    const unit = inner.trim().replace(/[\s-]+/g, "_");
    return unit ? `_${unit}` : "";
  });
  return s.replace(/[\s-]+/g, "_");
}

/**
 * Undo the export guard and Excel's `="00123"` text trick.
 * A leading apostrophe comes off only when the next character is = + - or @.
 */
export function unguardCell(s: string): string {
  let t = s;
  if (t.length >= 2 && t[0] === "'" && "=+-@".includes(t[1]!)) t = t.slice(1);
  const wrapped = /^="([\s\S]*)"$/.exec(t);
  return wrapped ? wrapped[1]! : t;
}

function csvCell(value: string | number | null | undefined): string {
  if (value == null) return "";
  let text = String(value);
  // Same rule as apps/web/src/lib/csv.ts. Numbers are never guarded, so a
  // negative reorder point stays a number Excel can add up.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function catalogToCsv(rows: CatalogCsvRow[]): string {
  const lines = [
    CATALOG_COLUMNS.join(","),
    ...rows.map((row) => CATALOG_COLUMNS.map((col) => csvCell(row[col])).join(",")),
  ];
  return BOM + lines.join("\r\n") + "\r\n";
}

/**
 * Records, including blank ones, with cell text exactly as saved (quotes
 * removed, nothing trimmed). parseCsv() drops blanks and trims, which would
 * renumber the rows and lose the guarded raw cell.
 */
function parseRecords(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function catalogFromCsv(text: string): CatalogParse {
  const records = parseRecords(text);
  const header = records[0];
  if (!header) return { rows: [], ignoredColumns: [], unknownColumns: [] };

  const ignoredColumns: string[] = [];
  const unknownColumns: string[] = [];
  const kept: { key: string; index: number }[] = [];
  const seenKept = new Set<string>();
  const seenIgnored = new Set<string>();
  const seenUnknown = new Set<string>();

  header.forEach((cell, index) => {
    const canonical = normalizeHeader(cell);
    if (IGNORED.has(canonical)) {
      if (!seenIgnored.has(canonical)) {
        seenIgnored.add(canonical);
        ignoredColumns.push(canonical);
      }
      return;
    }
    if (KNOWN.has(canonical)) {
      if (!seenKept.has(canonical)) {
        seenKept.add(canonical);
        kept.push({ key: canonical, index });
      }
      return;
    }
    const original = cell.trim();
    if (original !== "" && !seenUnknown.has(original)) {
      seenUnknown.add(original);
      unknownColumns.push(original);
    }
  });

  const rows: CatalogParse["rows"] = [];
  for (let i = 1; i < records.length; i++) {
    const cells = records[i]!;
    if (cells.every((c) => c.trim() === "")) continue;
    const fields: Record<string, string> = {};
    const raw: Record<string, string> = {};
    for (const col of kept) {
      const rawCell = cells[col.index] ?? "";
      raw[col.key] = rawCell;
      fields[col.key] = unguardCell(rawCell.trim());
    }
    rows.push({ row: i + 1, fields, raw });
  }

  return { rows, ignoredColumns, unknownColumns };
}
