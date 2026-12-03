import { Button, Checkbox, Group, Modal, Select, Stack, Text, TextInput } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { applyTransform, formatUsd, parseUsd, type Basis, type Transform, type TransformInput } from "@pi/domain";
import { useEffect, useState } from "react";
import { plural, toastErr } from "../../components/ui";
import { get } from "../../lib/api";
import { usePhone } from "../../lib/phone";
import type { BatchResult, Item, Vendor } from "../../lib/types";
import { DiffPreview, modalStyles, postBatch, type BatchRequest } from "./CatalogImport";

type Kind = Transform["kind"];
type RoundTo = Extract<Transform, { kind: "round" }>["to"];
type RoundDir = Extract<Transform, { kind: "round" }>["dir"];
type SetField = Extract<Transform, { kind: "set" }>["field"];
type ReplaceField = Extract<Transform, { kind: "replace" }>["field"];

type Draft =
  | { kind: "markup"; pct: string; basis: Basis }
  | { kind: "margin"; pct: string; basis: Basis }
  | { kind: "adjust"; by: "pct" | "amount"; pct: string; amount: string }
  | { kind: "round"; to: RoundTo; dir: RoundDir }
  | { kind: "set"; field: SetField; value: string; clear: boolean }
  | { kind: "replace"; field: ReplaceField; find: string; replace: string; matchCase: boolean; wholeCell: boolean };

type ItemDetail = Item & { rowHash: string; pool: { qty: number; valueCents: number } | null };
type BulkEditTarget = Pick<Item, "id" | "isBundle">;

const TRANSFORMS: { value: Kind; label: string }[] = [
  { value: "markup", label: "Price from cost (markup)" },
  { value: "margin", label: "Price from cost (margin)" },
  { value: "adjust", label: "Adjust price" },
  { value: "round", label: "Round price" },
  { value: "set", label: "Set field" },
  { value: "replace", label: "Find and replace" },
];

const ROUND_TO: { value: RoundTo; label: string }[] = [
  { value: ".99", label: ".99" },
  { value: ".95", label: ".95" },
  { value: ".00", label: ".00" },
  { value: "0.05", label: "nearest 0.05" },
];

const SET_FIELDS: { value: SetField; label: string }[] = [
  { value: "brand", label: "Brand" },
  { value: "category", label: "Category" },
  { value: "defaultVendor", label: "Vendor" },
  { value: "reorderPoint", label: "Reorder minimum" },
  { value: "reorderQty", label: "Reorder quantity" },
  { value: "active", label: "Active" },
];

const REPLACE_FIELDS: { value: ReplaceField; label: string }[] = [
  { value: "name", label: "Name" },
  { value: "brand", label: "Brand" },
  { value: "category", label: "Category" },
  { value: "modelNumber", label: "Model number" },
];

function blank(kind: Kind): Draft {
  switch (kind) {
    case "markup":
    case "margin":
      return { kind, pct: "", basis: "avg" };
    case "adjust":
      return { kind, by: "pct", pct: "", amount: "" };
    case "round":
      return { kind, to: ".99", dir: "nearest" };
    case "set":
      return { kind, field: "brand", value: "", clear: false };
    case "replace":
      return { kind, field: "name", find: "", replace: "", matchCase: false, wholeCell: false };
  }
}

function readNumber(text: string, label: string) {
  const value = Number(text.trim().replace(/%$/, ""));
  if (text.trim() === "" || !Number.isFinite(value)) throw new Error(`Enter a ${label}`);
  return value;
}

/** Half-up, matching applyTransform, so the $10 example is the price the step would write. */
function costExample(kind: "markup" | "margin", pct: number) {
  const cost = 1000;
  const cents = kind === "markup" ? Math.floor(cost * (1 + pct / 100) + 0.5) : Math.floor(cost / (1 - pct / 100) + 0.5);
  return `cost $10.00 → ${formatUsd(cents)}`;
}

function toTransform(step: Draft): Transform {
  if (step.kind === "markup" || step.kind === "margin") {
    const pct = readNumber(step.pct, "percent");
    if (step.kind === "margin" && !(pct >= 0 && pct < 100)) throw new Error("Margin percent must be at least 0 and under 100");
    return { kind: step.kind, pct, basis: step.basis };
  }
  if (step.kind === "adjust") {
    if (step.by === "pct") return { kind: "adjust", pct: readNumber(step.pct, "percent") };
    const amountCents = parseUsd(step.amount);
    if (amountCents == null) throw new Error("Enter a dollar amount, like 1.50 or -0.25");
    return { kind: "adjust", amountCents };
  }
  if (step.kind === "round") return { kind: "round", to: step.to, dir: step.dir };
  if (step.kind === "set") {
    if (step.field === "active") return { kind: "set", field: "active", value: step.value !== "false" };
    if (step.field === "reorderPoint" || step.field === "reorderQty") {
      if (step.clear || step.value.trim() === "") return { kind: "set", field: step.field, value: null };
      const value = Number(step.value);
      if (!Number.isInteger(value) || value < 0) throw new Error("Reorder values are whole numbers, 0 or more");
      return { kind: "set", field: step.field, value };
    }
    if (step.clear || step.value.trim() === "") return { kind: "set", field: step.field, value: null };
    return { kind: "set", field: step.field, value: step.value.trim() };
  }
  if (!step.find) throw new Error("Enter the text to find");
  return {
    kind: "replace", field: step.field, find: step.find, replace: step.replace,
    matchCase: step.matchCase, wholeCell: step.wholeCell,
  };
}

function toBatchFields(fields: ReturnType<typeof applyTransform>[number]["fields"], vendors: Vendor[]) {
  const out: Record<string, unknown> = {};
  if (fields.priceCents !== undefined) out.priceCents = fields.priceCents;
  if (fields.name !== undefined) out.name = fields.name;
  if ("brand" in fields) out.brand = fields.brand;
  if ("category" in fields) out.category = fields.category;
  if ("modelNumber" in fields) out.modelNumber = fields.modelNumber;
  if ("reorderPoint" in fields) out.reorderPoint = fields.reorderPoint;
  if ("reorderQty" in fields) out.reorderQty = fields.reorderQty;
  if ("active" in fields) out.isActive = fields.active;
  if ("defaultVendor" in fields) {
    if (!fields.defaultVendor) out.defaultVendorId = null;
    else {
      const vendor = vendors.find((entry) => entry.name.trim().toLowerCase() === fields.defaultVendor!.trim().toLowerCase());
      if (!vendor) throw new Error(`No vendor called "${fields.defaultVendor}"`);
      out.defaultVendorId = vendor.id;
    }
  }
  return out;
}

async function loadDetails(items: BulkEditTarget[]) {
  const details: ItemDetail[] = [];
  for (let i = 0; i < items.length; i += 20) {
    details.push(...await Promise.all(items.slice(i, i + 20).map((item) => get<ItemDetail>(`/items/${item.id}`))));
  }
  return details;
}

function StepEditor({ index, step, vendors, onChange, onRemove }: {
  index: number;
  step: Draft;
  vendors: Vendor[];
  onChange: (step: Draft) => void;
  onRemove: (() => void) | null;
}) {
  const label = index === 0 ? "Transform" : `Transform ${index + 1}`;
  const pct = step.kind === "markup" || step.kind === "margin" ? Number(step.pct) : NaN;
  const example = (step.kind === "markup" || step.kind === "margin") && step.pct.trim() !== "" && Number.isFinite(pct) && (step.kind === "markup" || (pct >= 0 && pct < 100))
    ? costExample(step.kind, pct)
    : null;
  return (
    <Stack gap="xs">
      <Group justify="space-between" align="end" wrap="nowrap">
        <Select
          label={label}
          data={TRANSFORMS}
          value={step.kind}
          allowDeselect={false}
          onChange={(value) => { if (value) onChange(blank(value as Kind)); }}
          style={{ flex: 1 }}
        />
        {onRemove ? <Button variant="subtle" size="compact-md" onClick={onRemove} aria-label={`Remove transform ${index + 1}`}>Remove</Button> : null}
      </Group>
      {step.kind === "markup" || step.kind === "margin" ? (
        <>
          <TextInput label="Percent" inputMode="decimal" value={step.pct} onChange={(event) => onChange({ ...step, pct: event.currentTarget.value })} />
          <Select
            label="Cost basis"
            data={[{ value: "avg", label: "Average cost" }, { value: "last", label: "Last cost" }]}
            value={step.basis}
            allowDeselect={false}
            onChange={(value) => { if (value === "avg" || value === "last") onChange({ ...step, basis: value }); }}
          />
          <Text size="sm" c="dimmed">{example ?? (step.kind === "margin" ? "40% margin: cost $10.00 → $16.67" : "40% markup: cost $10.00 → $14.00")}</Text>
        </>
      ) : null}
      {step.kind === "adjust" ? (
        <>
          <Select
            label="Adjust by"
            data={[{ value: "pct", label: "Percent" }, { value: "amount", label: "Dollar amount" }]}
            value={step.by}
            allowDeselect={false}
            onChange={(value) => { if (value === "pct" || value === "amount") onChange({ ...step, by: value }); }}
          />
          {step.by === "pct"
            ? <TextInput label="Percent" inputMode="decimal" value={step.pct} onChange={(event) => onChange({ ...step, pct: event.currentTarget.value })} />
            : <TextInput label="Amount" inputMode="decimal" value={step.amount} onChange={(event) => onChange({ ...step, amount: event.currentTarget.value })} />}
        </>
      ) : null}
      {step.kind === "round" ? (
        <>
          <Select label="Round to" data={ROUND_TO} value={step.to} allowDeselect={false} onChange={(value) => {
            if (value === ".99" || value === ".95" || value === ".00" || value === "0.05") onChange({ ...step, to: value });
          }} />
          <Select label="Direction" data={[{ value: "up", label: "Up" }, { value: "nearest", label: "Nearest" }, { value: "down", label: "Down" }]} value={step.dir} allowDeselect={false} onChange={(value) => {
            if (value === "up" || value === "nearest" || value === "down") onChange({ ...step, dir: value });
          }} />
        </>
      ) : null}
      {step.kind === "set" ? (
        <>
          <Select label="Field" data={SET_FIELDS} value={step.field} allowDeselect={false} onChange={(value) => {
            if (SET_FIELDS.some((field) => field.value === value)) onChange({ ...step, field: value as SetField, value: value === "active" ? "true" : "", clear: false });
          }} />
          {step.field === "active" ? (
            <Select label="Value" data={[{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }]} value={step.value || "true"} allowDeselect={false} onChange={(value) => { if (value) onChange({ ...step, value }); }} />
          ) : step.field === "defaultVendor" ? (
            <Select label="Value" placeholder="Vendor" data={vendors.map((vendor) => ({ value: vendor.name, label: vendor.name }))} value={step.value || null} clearable searchable onChange={(value) => onChange({ ...step, value: value ?? "", clear: !value })} />
          ) : (
            <TextInput label="Value" value={step.value} disabled={step.clear} onChange={(event) => onChange({ ...step, value: event.currentTarget.value })} />
          )}
          {step.field === "active" ? null : <Checkbox label="Clear field" checked={step.clear} onChange={(event) => onChange({ ...step, clear: event.currentTarget.checked })} />}
        </>
      ) : null}
      {step.kind === "replace" ? (
        <>
          <Select label="Field" data={REPLACE_FIELDS} value={step.field} allowDeselect={false} onChange={(value) => {
            if (REPLACE_FIELDS.some((field) => field.value === value)) onChange({ ...step, field: value as ReplaceField });
          }} />
          <TextInput label="Find" value={step.find} onChange={(event) => onChange({ ...step, find: event.currentTarget.value })} />
          <TextInput label="Replace with" value={step.replace} onChange={(event) => onChange({ ...step, replace: event.currentTarget.value })} />
          <Checkbox label="Match case" checked={step.matchCase} onChange={(event) => onChange({ ...step, matchCase: event.currentTarget.checked })} />
          <Checkbox label="Whole cell" checked={step.wholeCell} onChange={(event) => onChange({ ...step, wholeCell: event.currentTarget.checked })} />
        </>
      ) : null}
    </Stack>
  );
}

/** Selection-bar transform. Desktop only: the stock list has no selection bar on a phone. */
export function BulkEdit({ items, onApplied }: { items: BulkEditTarget[]; onApplied: () => Promise<void> }) {
  const phone = usePhone();
  const wide = useMediaQuery("(min-width: 900px)") ?? true;
  const [open, setOpen] = useState(false);
  const [steps, setSteps] = useState<Draft[]>([blank("adjust")]);
  const [busy, setBusy] = useState(false);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [preview, setPreview] = useState<{ result: BatchResult; request: BatchRequest } | null>(null);
  const targets = items.filter((item) => !item.isBundle);
  const wantsVendor = steps.some((step) => step.kind === "set" && step.field === "defaultVendor");
  useEffect(() => {
    if (!open || !wantsVendor || vendors.length) return;
    void get<Vendor[]>("/vendors").then(setVendors).catch(toastErr);
  }, [open, wantsVendor, vendors.length]);
  if (!wide || phone) return null;

  const previewChanges = async () => {
    if (busy || targets.length === 0) return;
    setBusy(true);
    try {
      const pipeline = steps.map(toTransform);
      const details = await loadDetails(targets);
      const inputs: TransformInput[] = details.map((item) => ({
        id: String(item.id),
        name: item.name,
        brand: item.brand ?? null,
        category: item.category ?? null,
        modelNumber: item.modelNumber ?? null,
        priceCents: item.priceCents ?? null,
        avgCostCents: item.pool && item.pool.qty > 0 ? item.pool.valueCents / item.pool.qty : null,
        lastCostCents: item.lastCostCents ?? null,
      }));
      const results = applyTransform(inputs, pipeline);
      const needsVendor = results.some((result) => "defaultVendor" in result.fields && result.fields.defaultVendor);
      const vendorList = needsVendor ? await get<Vendor[]>("/vendors") : vendors;
      if (needsVendor) setVendors(vendorList);
      const notes = results.flatMap((result) => result.skipped ? [`${details.find((item) => String(item.id) === result.id)?.sku ?? result.id} skipped: ${result.skipped}`] : []);
      const below = results.filter((result) => result.flags?.includes("below_cost")).length;
      if (below) notes.push(below === 1 ? "1 price is below cost" : `${below} prices are below cost`);
      const rows = results.flatMap((result, index) => {
        if (result.skipped || Object.keys(result.fields).length === 0) return [];
        const item = details.find((entry) => String(entry.id) === result.id);
        if (!item?.rowHash) throw new Error("This item has no row hash yet. Reload Stock and try again.");
        return [{ row: index + 1, id: item.id, hash: item.rowHash, fields: toBatchFields(result.fields, vendorList) }];
      });
      if (!rows.length) throw new Error(notes[0] ?? "These steps do not change the selected items.");
      const request: BatchRequest = { source: "bulk", rows };
      const result = await postBatch(request, false);
      if (notes.length) result.notes = [...notes, ...result.notes];
      setPreview({ result, request });
      setOpen(false);
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button size="compact-md" variant="light" onClick={() => setOpen(true)}>Bulk edit</Button>
      <Modal styles={modalStyles} opened={open} onClose={() => { if (!busy) setOpen(false); }} title="Bulk edit" size="lg" closeOnClickOutside={!busy} closeOnEscape={!busy} closeButtonProps={{ "aria-label": "Close", style: { minWidth: 44, minHeight: 44 } }}>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {plural(targets.length, "selected item")}. Each step uses the price the previous step produced. Nothing is saved until you preview and apply.
            {items.length !== targets.length ? ` ${plural(items.length - targets.length, "bundle")} stays on the bundle page.` : ""}
          </Text>
          {steps.map((step, index) => (
            <StepEditor
              key={`${index}-${step.kind}`}
              index={index}
              step={step}
              vendors={vendors}
              onChange={(next) => setSteps(steps.map((current, at) => at === index ? next : current))}
              onRemove={steps.length > 1 ? () => setSteps(steps.filter((_, at) => at !== index)) : null}
            />
          ))}
          <Group justify="space-between">
            <Button variant="default" disabled={steps.length >= 4} onClick={() => setSteps([...steps, blank("round")])}>Add step</Button>
            <Button onClick={() => void previewChanges()} loading={busy} disabled={targets.length === 0}>Preview changes</Button>
          </Group>
        </Stack>
      </Modal>
      {preview ? (
        <DiffPreview
          result={preview.result}
          request={preview.request}
          onApplied={onApplied}
          onClose={(committed) => {
            setPreview(null);
            if (!committed) setOpen(true);
          }}
        />
      ) : null}
    </>
  );
}
