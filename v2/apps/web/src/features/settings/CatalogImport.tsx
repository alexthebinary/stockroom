import { Button, Group, Modal, Stack, Switch, Text, Textarea } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { normalizeHeader, parseUsd, unguardCell } from "@pi/domain";
import type { CSSProperties, RefObject } from "react";
import { useState } from "react";
import { AlertBanner } from "../../components/Card";
import { DataTable } from "../../components/DataTable";
import { StatusPill } from "../../components/StatusPill";
import { plural, toastErr, toastOk } from "../../components/ui";
import { ApiError, companyId, get, scopeHeaders } from "../../lib/api";
import { downloadCsv } from "../../lib/csv";
import { usePhone } from "../../lib/phone";
import type { BatchResult, BatchRow, Vendor } from "../../lib/types";
import { inToCm, lbToKg } from "../../lib/units";

export const modalStyles = {
  content: {
    background: "var(--surface)",
    color: "var(--text)",
    border: "1px solid var(--surface-border)",
    borderRadius: "var(--radius-card)",
    boxShadow: "var(--shadow-card)",
  } satisfies CSSProperties,
  header: { background: "transparent" } satisfies CSSProperties,
  title: { color: "var(--text-strong)", fontSize: "var(--text-lg)", fontWeight: 600, lineHeight: 1.3 } satisfies CSSProperties,
};

const closeButton = { "aria-label": "Close", style: { minWidth: 44, minHeight: 44 } };

export type BatchSource = "csv" | "paste" | "bulk" | "grid";

export type BatchRequest = {
  csv?: string;
  rows?: { row: number; id?: unknown; hash?: unknown; fields: Record<string, unknown> }[];
  source: BatchSource;
};

/** api() throws away a 409 body. The fresh plan is that body; the toast is the only signal. */
export class CatalogConflict extends Error {
  constructor(readonly result: BatchResult) {
    super("The catalog changed since your preview");
    this.name = "CatalogConflict";
  }
}

export async function postBatch(request: BatchRequest, commit: boolean, expect?: { create: number; update: number }): Promise<BatchResult> {
  const headers = scopeHeaders();
  let response: Response;
  try {
    response = await fetch("/api/items/batch", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ ...request, commit, ...(expect ? { expect } : {}) }),
    });
  } catch {
    throw new ApiError("No connection. Your work is safe on this device; try again when you're back online.", 0);
  }
  const text = await response.text();
  scopeHeaders();
  const data = text ? JSON.parse(text) as BatchResult & { error?: string } : null;
  if (response.status === 409 && data?.summary && Array.isArray(data.rows)) throw new CatalogConflict(data);
  if (!response.ok) throw new ApiError(data?.error ?? `Request failed (${response.status})`, response.status);
  return data as BatchResult;
}

/** Fetch with the same company and profile headers as api(), then save through downloadCsv. */
export async function downloadCatalog() {
  const headers = scopeHeaders();
  let response: Response;
  try {
    response = await fetch("/api/items/catalog.csv", { headers });
  } catch {
    throw new ApiError("No connection. Your work is safe on this device; try again when you're back online.", 0);
  }
  const text = await response.text();
  scopeHeaders();
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try { message = (JSON.parse(text) as { error?: string }).error ?? message; } catch { /* a csv error page has no JSON */ }
    throw new ApiError(message, response.status);
  }
  const named = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
  const filename = named && /^catalog-.*\.csv$/i.test(named) ? named : `catalog-${companyId}-${new Date().toISOString().slice(0, 10)}.csv`;
  downloadCsv(filename, text.replace(/^\uFEFF/, ""));
}

const FIELD_LABEL: Record<string, string> = {
  sku: "SKU", name: "Name", brand: "Brand", category: "Category",
  model_number: "Model", serial_number: "Serial",
  weight_lb: "Weight", length_in: "Length", width_in: "Width", height_in: "Height",
  vendor: "Vendor", reorder_point: "Reorder minimum", reorder_qty: "Reorder quantity",
  price: "Price", active: "Active", tracking: "Tracking", condition: "Condition",
};

const FLAG_TEXT: Record<string, string> = {
  sku_rename: "Old SKU stops scanning; past documents will print the new SKU",
  maybe_excel_mangled: "Excel may have changed this SKU",
  price_removed: "Price removed",
  deactivate: "Item will be deactivated",
  reactivate: "Item will be reactivated",
  big_price_move: "Price moves more than 50%",
  below_cost: "Price is below cost",
};

const PILL: Record<BatchRow["status"], { status: string; label: string }> = {
  create: { status: "POSTED", label: "Add" },
  update: { status: "OPEN", label: "Change" },
  unchanged: { status: "CANCELED", label: "Same" },
  conflict: { status: "OVERDUE", label: "Conflict" },
  error: { status: "FAILED", label: "Fix" },
};

function side(value: string | null | undefined) {
  return value == null || value === "" ? "—" : value;
}

function changeText(row: BatchRow) {
  return (row.changes ?? []).map((change) => `${FIELD_LABEL[change.field] ?? change.field} ${side(change.from)} → ${side(change.to)}`).join(" · ");
}

function FlagLines({ row }: { row: BatchRow }) {
  const flags = row.flags ?? [];
  return (
    <>
      {flags.filter((flag) => flag !== "matched_by_sku").map((flag) => (
        <Text key={flag} size="sm" style={{ color: "var(--warn-fg)" }}>{FLAG_TEXT[flag] ?? flag}</Text>
      ))}
      {flags.includes("matched_by_sku") ? <Text size="sm" c="dimmed">Matched by SKU (no id in file)</Text> : null}
      {(row.errors ?? []).map((error) => <Text key={error} size="sm" style={{ color: "var(--warn-fg)" }}>{error}</Text>)}
    </>
  );
}

export function DiffPreview({ result, request, filename, onClose, onApplied }: {
  result: BatchResult;
  request: BatchRequest;
  filename?: string;
  /** Cancel returns false. A saved batch returns true so paste can stay closed. */
  onClose: (committed: boolean) => void;
  onApplied: () => Promise<void>;
}) {
  const phone = usePhone();
  const [shown, setShown] = useState(result);
  const [showSame, setShowSame] = useState(false);
  const [busy, setBusy] = useState(false);
  const fix = shown.summary.error + shown.summary.conflict;
  const count = shown.summary.create + shown.summary.update;
  const visible = showSame ? shown.rows : shown.rows.filter((row) => row.status !== "unchanged");
  const apply = async () => {
    if (busy || fix > 0 || count === 0) return;
    setBusy(true);
    try {
      const saved = await postBatch(request, true, { create: shown.summary.create, update: shown.summary.update });
      if (!saved.commit) {
        setShown(saved);
        toastErr(new Error("Nothing was saved. Review the new preview."));
        return;
      }
      toastOk(`Saved ${plural(saved.summary.create + saved.summary.update, "change")}`);
      await onApplied();
      onClose(true);
    } catch (error) {
      if (error instanceof CatalogConflict) {
        setShown(error.result);
        notifications.show({ message: "The catalog changed since your preview", color: "orange", autoClose: 7000 });
        return;
      }
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      styles={modalStyles}
      opened
      onClose={() => { if (!busy) onClose(false); }}
      title="Review changes"
      size="lg"
      fullScreen={phone}
      closeOnClickOutside={!busy}
      closeOnEscape={!busy}
      withCloseButton={!busy}
      closeButtonProps={closeButton}
    >
      <Stack gap="md">
        {filename ? <Text fw={600} size="sm">{filename}</Text> : null}
        <Text size="sm" c="dimmed">Nothing is saved until you apply. Every row is saved together, or none of them.</Text>
        <Group gap={6} role="status" aria-label="Catalog diff">
          <span className="chip">{shown.summary.update} to change</span>
          <Text span size="sm" c="dimmed">·</Text>
          <span className="chip">{shown.summary.create} to add</span>
          <Text span size="sm" c="dimmed">·</Text>
          <span className="chip">{shown.summary.unchanged} unchanged</span>
          <Text span size="sm" c="dimmed">·</Text>
          <span className="chip" data-tone={fix > 0 ? "attention" : undefined}>{fix} to fix</span>
        </Group>
        {(shown.notes ?? []).map((note) => <Text key={note} size="sm" style={{ color: "var(--warn-fg)" }}>{note}</Text>)}
        <Switch label="Show unchanged" checked={showSame} onChange={(event) => setShowSame(event.currentTarget.checked)} />
        {fix > 0 ? <AlertBanner tone="warn" action={null}>Fix the {plural(fix, "row")} in your file and upload again.</AlertBanner> : null}
        <DataTable
          variant="card"
          label="Catalog changes"
          rows={visible}
          rowKey={(row) => `${row.row}-${row.status}-${row.sku}`}
          empty={showSame ? "No rows in this preview." : "Nothing to change. Show unchanged lists the rest."}
          columns={[
            { key: "row", label: "Row", width: 64, render: (row) => row.row },
            { key: "sku", label: "SKU", width: 140, primary: true, mono: true, render: (row) => row.sku || "—" },
            { key: "status", label: "Status", width: 110, render: (row) => <StatusPill status={PILL[row.status].status} label={PILL[row.status].label} /> },
            { key: "changes", label: "Changes", minWidth: 220, render: (row) => <Stack gap={2}><span>{changeText(row) || row.name || "—"}</span><FlagLines row={row} /></Stack> },
          ]}
          phone={(row) => ({
            title: row.sku || `Row ${row.row}`,
            meta: [changeText(row) || row.name, ...(row.errors ?? []), ...(row.flags ?? []).map((flag) => flag === "matched_by_sku" ? "Matched by SKU (no id in file)" : FLAG_TEXT[flag])].filter(Boolean).join(" · "),
            aside: <StatusPill status={PILL[row.status].status} label={PILL[row.status].label} />,
          })}
        />
        <Group justify="flex-end">
          <Button variant="default" style={{ minHeight: 44 }} onClick={() => onClose(false)} disabled={busy}>Cancel</Button>
          <Button style={{ minHeight: 44 }} onClick={() => void apply()} loading={busy} disabled={fix > 0 || count === 0}>
            Apply {count} {count === 1 ? "change" : "changes"}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function splitTsv(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === "\t") { cells.push(cell); cell = ""; }
    else cell += ch;
  }
  cells.push(cell);
  return cells;
}

type PasteRecord = { row: number; cells: string[] };

function parseTsv(text: string): { headers: string[]; records: PasteRecord[] } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  if (!lines.length || lines[0]!.trim() === "") return { headers: [], records: [] };
  const headers = splitTsv(lines[0]!).map((cell) => normalizeHeader(unguardCell(cell)));
  const records: PasteRecord[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]!.trim() === "") continue;
    records.push({ row: i + 1, cells: splitTsv(lines[i]!).map((cell) => unguardCell(cell.trim())) });
  }
  return { headers, records };
}

function column(headers: string[], cells: string[], key: string): string | undefined {
  const index = headers.indexOf(key);
  return index < 0 ? undefined : cells[index] ?? "";
}

const IMPERIAL = { weight_lb: "weightKg", length_in: "lengthCm", width_in: "widthCm", height_in: "heightCm" } as const;
const METRIC = { weight_kg: "weightKg", length_cm: "lengthCm", width_cm: "widthCm", height_cm: "heightCm" } as const;

function measure(text: string, metric: boolean, field: string): number | null {
  if (text === "") return null;
  const value = Number(text);
  if (!Number.isFinite(value)) throw new Error(`"${text}" is not a number (${field})`);
  if (metric) return value;
  return field === "weightKg" ? lbToKg(value) : inToCm(value);
}

function activeValue(text: string): boolean | string | undefined {
  if (text === "") return undefined;
  const value = text.toLowerCase();
  if (["yes", "true", "1"].includes(value)) return true;
  if (["no", "false", "0"].includes(value)) return false;
  return text;
}

/** TSV with a header row becomes batch rows. sku + price and no id is a SKU match. */
async function pasteRows(text: string): Promise<{ request: BatchRequest; errors: BatchRow[]; notes: string[] }> {
  const { headers, records } = parseTsv(text);
  if (!headers.length || !records.length) throw new Error("Paste a header row and at least one item.");
  const notes: string[] = [];
  if (headers.some((header) => header === "avg_cost" || header === "on_hand")) {
    notes.push("On hand and average cost are read-only here; use Adjustments");
  }
  const known = new Set([
    "id", "sku", "name", "brand", "category", "model_number", "serial_number", "price", "active",
    "reorder_point", "reorder_qty", "tracking", "condition", "vendor", "cost", "barcode", "pack_qty", "vendor_sku",
    "row_hash", "company", "avg_cost", "on_hand", ...Object.keys(IMPERIAL), ...Object.keys(METRIC),
  ]);
  const unknown = headers.filter((header) => header && !known.has(header));
  if (unknown.length) notes.push(`Unknown columns ignored: ${unknown.join(", ")}`);
  const foreign = records.map((record) => column(headers, record.cells, "company")).find((value) => value && value !== companyId);
  if (foreign) throw new Error(`This file is from company ${foreign}`);
  const needsVendor = headers.includes("vendor") || headers.includes("vendor_sku");
  const vendors = needsVendor ? await get<Vendor[]>("/vendors") : [];
  const rows: BatchRequest["rows"] = [];
  const errors: BatchRow[] = [];

  for (const record of records) {
    const at = (key: string) => column(headers, record.cells, key);
    const problems: string[] = [];
    const fields: Record<string, unknown> = {};
    const sku = at("sku");
    const name = at("name");
    if (sku !== undefined) fields.sku = sku;
    if (name !== undefined && name !== "") fields.name = name;
    for (const [key, field] of [["brand", "brand"], ["category", "category"], ["model_number", "modelNumber"], ["serial_number", "serialNumber"]] as const) {
      const value = at(key);
      if (value !== undefined) fields[field] = value;
    }
    const price = at("price");
    if (price !== undefined) {
      if (price === "") fields.priceCents = null;
      else {
        const cents = parseUsd(price);
        fields.priceCents = cents == null ? price : cents;
      }
    }
    const active = at("active");
    if (active !== undefined) {
      const value = activeValue(active);
      if (value !== undefined) fields.isActive = value;
    }
    for (const [key, field] of [["reorder_point", "reorderPoint"], ["reorder_qty", "reorderQty"]] as const) {
      const value = at(key);
      if (value === undefined || value === "") continue;
      const number = Number(value);
      fields[field] = Number.isFinite(number) ? number : value;
    }
    const imperial = Object.keys(IMPERIAL).some((key) => at(key));
    const metric = Object.keys(METRIC).some((key) => at(key));
    if (imperial && metric) problems.push("Use either kg/cm or lb/in in a row");
    else {
      const source = metric ? METRIC : IMPERIAL;
      for (const [key, field] of Object.entries(source)) {
        const value = at(key);
        if (value === undefined) continue;
        try { fields[field] = measure(value, metric, field); } catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
      }
    }
    const tracking = at("tracking");
    if (tracking) fields.trackingMode = tracking.toUpperCase();
    const condition = at("condition");
    if (condition) fields.condition = condition.toUpperCase();
    const vendorName = at("vendor");
    let vendorId: number | null | undefined;
    if (vendorName !== undefined) {
      if (vendorName === "") vendorId = null;
      else {
        vendorId = vendors.find((vendor) => vendor.name.trim().toLowerCase() === vendorName.toLowerCase())?.id ?? null;
        if (vendorId == null) problems.push(`No vendor called "${vendorName}"`);
      }
      if (!problems.length) fields.defaultVendorId = vendorId;
    }
    const cost = at("cost");
    if (cost) {
      const cents = parseUsd(cost);
      fields.lastCostCents = cents == null ? cost : cents;
    }
    const barcode = at("barcode");
    const pack = at("pack_qty");
    if (pack && !barcode) problems.push("Pack quantity requires a barcode");
    if (barcode) {
      const packQty = pack ? Number(pack) : 1;
      fields.barcodes = [{ raw: barcode, packQty: Number.isFinite(packQty) ? packQty : pack }];
    }
    const vendorSku = at("vendor_sku");
    if (vendorSku && vendorId == null) problems.push("Vendor SKU requires a vendor");
    if (vendorSku && vendorId != null) fields.vendorItems = [{ vendorId, vendorSku, lastCostCents: typeof fields.lastCostCents === "number" ? fields.lastCostCents : 0 }];
    const idText = at("id");
    const hash = at("row_hash");
    const id = idText && /^\d+$/.test(idText) ? Number(idText) : idText || undefined;
    if (problems.length) {
      errors.push({ row: record.row, status: "error", sku: sku ?? "", name: name ?? "", errors: problems });
      continue;
    }
    rows.push({ row: record.row, ...(id !== undefined ? { id } : {}), ...(hash ? { hash } : {}), fields });
  }
  return { request: { source: "paste", rows }, errors, notes };
}

function mergeErrors(result: BatchResult, errors: BatchRow[], notes: string[]): BatchResult {
  const merged = [...result.notes];
  for (const note of notes) if (!merged.includes(note)) merged.push(note);
  if (!errors.length && merged.length === result.notes.length) return result;
  return {
    ...result,
    notes: merged,
    rows: [...result.rows, ...errors].sort((a, b) => a.row - b.row),
    summary: { ...result.summary, error: result.summary.error + errors.length },
  };
}

function emptyResult(errors: BatchRow[], notes: string[]): BatchResult {
  return {
    commit: false, batchId: "", company: companyId, notes,
    summary: { create: 0, update: 0, unchanged: 0, conflict: 0, error: errors.length },
    rows: errors,
  };
}

export function CatalogImport({ fileRef, pasteOpen, onPasteOpenChange, onApplied }: {
  fileRef: RefObject<HTMLInputElement | null>;
  pasteOpen: boolean;
  onPasteOpenChange: (open: boolean) => void;
  onApplied: () => Promise<void>;
}) {
  const phone = usePhone();
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ result: BatchResult; request: BatchRequest; filename?: string; source: BatchSource } | null>(null);

  const openPreview = (result: BatchResult, request: BatchRequest, filename?: string) => {
    setPreview({ result, request, filename, source: request.source });
    onPasteOpenChange(false);
  };

  const pick = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    try {
      const csv = await file.text();
      const result = await postBatch({ csv, source: "csv" }, false);
      openPreview(result, { csv, source: "csv" }, file.name);
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const previewPaste = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { request, errors, notes } = await pasteRows(paste);
      if (!request.rows?.length && !errors.length) throw new Error("Paste a header row and at least one item.");
      const result = request.rows?.length
        ? mergeErrors(await postBatch(request, false), errors, notes)
        : emptyResult(errors, notes);
      openPreview(result, request.rows?.length ? request : { source: "paste", rows: [] });
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input ref={fileRef} type="file" accept=".csv,text/csv" hidden aria-hidden="true" tabIndex={-1} disabled={busy} onChange={(event) => void pick(event.currentTarget.files?.[0] ?? null)} />
      <Modal styles={modalStyles} opened={pasteOpen && preview == null} onClose={() => { if (!busy) onPasteOpenChange(false); }} title="Paste from Excel" size="lg" fullScreen={phone} closeOnClickOutside={!busy} closeOnEscape={!busy} closeButtonProps={closeButton}>
        <Stack gap="md">
          <Text size="sm" c="dimmed">Copy a block from Excel, including the header row. A sku and price, with no id, updates the matching item. Nothing is saved until you apply.</Text>
          <Textarea label="Paste rows from Excel" autosize minRows={6} maxRows={16} value={paste} onChange={(event) => setPaste(event.currentTarget.value)} placeholder={"sku\tprice\nABC-1\t12.50"} styles={{ input: { fontFamily: "ui-monospace, monospace" } }} />
          <Group justify="flex-end">
            <Button variant="default" style={{ minHeight: 44 }} onClick={() => onPasteOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button style={{ minHeight: 44 }} onClick={() => void previewPaste()} loading={busy} disabled={paste.trim() === ""}>Preview changes</Button>
          </Group>
        </Stack>
      </Modal>
      {preview ? (
        <DiffPreview
          result={preview.result}
          request={preview.request}
          filename={preview.filename}
          onApplied={onApplied}
          onClose={(committed) => {
            const source = preview.source;
            setPreview(null);
            if (!committed && source === "paste") onPasteOpenChange(true);
          }}
        />
      ) : null}
    </>
  );
}
