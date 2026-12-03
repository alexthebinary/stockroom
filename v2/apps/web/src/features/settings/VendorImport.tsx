import { Button, Group, Modal, NumberInput, Select, Stack, Switch, Text, Textarea } from "@mantine/core";
import { normalizeHeader, parseCsv } from "@pi/domain";
import { useState } from "react";
import { AlertBanner } from "../../components/Card";
import { DataTable } from "../../components/DataTable";
import { StatusPill } from "../../components/StatusPill";
import { plural, toastErr, toastOk } from "../../components/ui";
import { ApiError, post, scopeHeaders } from "../../lib/api";
import { usePhone } from "../../lib/phone";
import type { Vendor } from "../../lib/types";
import { modalStyles } from "./CatalogImport";

type InputRow = { row: number; id?: number; fields: Record<string, unknown> };
type Status = "create" | "update" | "unchanged" | "error";
type Change = { field: string; from: unknown; to: unknown };
type ResultRow = { row: number; name: string; status: Status; changes?: Change[]; errors?: string[] };
type Plan = { commit: boolean; summary: Record<Status, number>; rows: ResultRow[] };

const HEADERS = {
  name: "name", email: "email", phone: "phone", address: "address",
  payment_terms_days: "paymentTermsDays", kind: "kind",
} as const;
const FIELD_LABELS: Record<string, string> = {
  name: "Name", email: "Email", phone: "Phone", address: "Address",
  paymentTermsDays: "Payment terms (days)", kind: "Kind", isActive: "Active",
};
const STATUS: Record<Status, { status: string; label: string }> = {
  create: { status: "POSTED", label: "Add" },
  update: { status: "OPEN", label: "Change" },
  unchanged: { status: "CANCELED", label: "Same" },
  error: { status: "FAILED", label: "Fix" },
};
const KINDS = [{ value: "SUPPLIER", label: "Supplier" }, { value: "CARRIER", label: "Carrier" }];

function pasteRows(text: string): InputRow[] {
  const input = text.trim();
  // Convert spreadsheet tabs to CSV delimiters while preserving quoted cells and literal commas.
  const csv = input.split(/\r?\n/, 1)[0]?.includes("\t")
    ? input.replace(/"(?:[^"]|"")*"|[^\t\r\n]+|\t/g, (cell) =>
        cell === "\t" ? "," : cell.startsWith('"') ? cell : `"${cell.replaceAll('"', '""')}"`,
      )
    : input;
  const records = parseCsv(csv);
  if (!records.length) throw new Error("Paste a header row and at least one vendor.");
  return records.map((record, index) => {
    const cells = Object.fromEntries(Object.entries(record).map(([key, value]) => [normalizeHeader(key), value]));
    if (!("name" in cells)) throw new Error("Include a name column in the header row.");
    const fields: InputRow["fields"] = {};
    for (const [header, field] of Object.entries(HEADERS)) {
      const value = cells[header];
      if (!value) continue;
      if (field === "paymentTermsDays") fields[field] = Number.isFinite(Number(value)) ? Number(value) : value;
      else fields[field] = field === "kind" ? value.toUpperCase() : value;
    }
    return { row: index + 2, fields };
  });
}

async function applyVendors(rows: InputRow[], { create, update }: Plan["summary"]): Promise<Plan> {
  // The regular API helper drops error bodies. A 409 here carries the plan to review again.
  const headers = scopeHeaders();
  let response: Response;
  try {
    response = await fetch("/api/vendors/batch", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ rows, commit: true, expect: { create, update } }),
    });
  } catch {
    throw new ApiError("No connection. Try again when you're back online.", 0);
  }
  const result = await response.json().catch(() => null) as (Plan & { error?: string }) | null;
  scopeHeaders();
  if ((response.ok || response.status === 409) && result?.summary && Array.isArray(result.rows)) return result;
  throw new ApiError(result?.error ?? `Request failed (${response.status})`, response.status);
}

function displayValue(field: string, value: unknown) {
  if (value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field === "kind") return KINDS.find((kind) => kind.value === value)?.label ?? String(value);
  return String(value);
}

function changeDetails(row: ResultRow) {
  return [
    ...(row.changes ?? []).map(({ field, from, to }) => `${FIELD_LABELS[field] ?? field} ${displayValue(field, from)} → ${displayValue(field, to)}`),
    ...(row.errors ?? []),
  ].join(" · ");
}

export function VendorImport({ vendors, onApplied }: { vendors?: Vendor[]; onApplied: () => Promise<void> }) {
  const phone = usePhone();
  const title = vendors ? "Bulk edit vendors" : "Paste vendors";
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [terms, setTerms] = useState<string | number>("");
  const [kind, setKind] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ inputs: InputRow[]; plan: Plan } | null>(null);
  const [showSame, setShowSame] = useState(false);
  const fields = {
    ...(terms !== "" ? { paymentTermsDays: typeof terms === "number" ? terms : Number(terms) } : {}),
    ...(kind ? { kind } : {}),
    ...(active !== null ? { isActive: active === "true" } : {}),
  };

  const close = () => {
    setOpen(false);
    setPreview(null);
  };

  const previewChanges = async () => {
    setBusy(true);
    try {
      const inputs = vendors ? vendors.map(({ id }, index) => ({ row: index + 1, id, fields })) : pasteRows(text);
      const plan = await post<Plan>("/vendors/batch", { rows: inputs, commit: false });
      setPreview({ inputs, plan });
      setShowSame(false);
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const plan = await applyVendors(preview.inputs, preview.plan.summary);
      if (!plan.commit) {
        setPreview({ inputs: preview.inputs, plan });
        toastErr(new Error("Review the updated vendor preview before applying again."));
        return;
      }
      close();
      setText("");
      setTerms("");
      setKind(null);
      setActive(null);
      toastOk(`Saved ${plural(plan.summary.create + plan.summary.update, "vendor change")}`);
      await onApplied();
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };

  const summary = preview?.plan.summary;
  const visible = preview?.plan.rows.filter((row) => showSame || row.status !== "unchanged") ?? [];
  return (
    <>
      <Button variant="light" size="compact-md" onClick={() => setOpen(true)}>{title}</Button>
      <Modal styles={modalStyles} opened={open} onClose={close} title={preview ? "Review vendor changes" : title}
        size="lg" fullScreen={phone} closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy}>
        <Stack gap="md">
          {summary ? (
            <>
              <Group gap={6} role="status" aria-label="Vendor diff">
                <span className="chip">{summary.create} to add</span>
                <span className="chip">{summary.update} to change</span>
                <span className="chip">{summary.unchanged} unchanged</span>
                <span className="chip" data-tone={summary.error ? "attention" : undefined}>{summary.error} to fix</span>
              </Group>
              {summary.error > 0 ? <AlertBanner tone="warn" action={null}>Fix the {plural(summary.error, "row")} before applying changes.</AlertBanner> : null}
              {summary.unchanged > 0 ? <Switch label="Show unchanged" checked={showSame} onChange={(event) => setShowSame(event.currentTarget.checked)} /> : null}
              <DataTable
                label="Vendor changes"
                rows={visible}
                rowKey={(row) => row.row}
                empty="No changes to apply."
                columns={[
                  { key: "row", label: "Row", width: 64, render: (row) => row.row },
                  { key: "name", label: "Vendor", primary: true, render: (row) => row.name || "—" },
                  { key: "status", label: "Status", width: 100, render: (row) => <StatusPill {...STATUS[row.status]} /> },
                  { key: "changes", label: "Changes", minWidth: 200, render: changeDetails },
                ]}
                phone={(row) => ({
                  title: row.name || `Row ${row.row}`, meta: changeDetails(row), aside: <StatusPill {...STATUS[row.status]} />,
                })}
              />
              <Group justify="flex-end">
                <Button variant="default" onClick={() => setPreview(null)} disabled={busy}>Back</Button>
                <Button onClick={() => void apply()} loading={busy} disabled={summary.error > 0 || summary.create + summary.update === 0}>Apply changes</Button>
              </Group>
            </>
          ) : (
            <>
              {vendors ? (
                <>
                  <Text size="sm" c="dimmed">{plural(vendors.length, "selected vendor")}. Fill in the fields you want to change.</Text>
                  <NumberInput label="Payment terms (days)" placeholder="Leave unchanged" min={0} max={365} allowDecimal={false} value={terms} onChange={setTerms} disabled={busy} />
                  <Select label="Kind" placeholder="Leave unchanged" data={KINDS} value={kind} onChange={setKind} clearable disabled={busy} />
                  <Select label="Active" placeholder="Leave unchanged" data={[{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }]} value={active} onChange={setActive} clearable disabled={busy} />
                </>
              ) : (
                <Textarea label="Vendor rows" description="Paste a spreadsheet selection or CSV with headers name, email, phone, address, payment_terms_days, kind. Only name is required."
                  value={text} onChange={(event) => setText(event.currentTarget.value)} autosize minRows={5} maxRows={12} disabled={busy} />
              )}
              <Group justify="flex-end">
                <Button onClick={() => void previewChanges()} loading={busy} disabled={vendors ? !Object.keys(fields).length : !text.trim()}>Preview changes</Button>
              </Group>
            </>
          )}
        </Stack>
      </Modal>
    </>
  );
}
