import { ActionIcon, Anchor, Button, Checkbox, Group, MultiSelect, NumberInput, Select, SimpleGrid, Stack, Text, Textarea, TextInput, Title } from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { State } from "@pi/domain";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertBanner, KpiCard } from "../../components/Card";
import { DataTable } from "../../components/DataTable";
import { useBlurErrors } from "../../components/form";
import { StatusPill } from "../../components/StatusPill";
import { formatDate, Loading, PageHeader, plural, Problem } from "../../components/ui";
import { get, post } from "../../lib/api";
import { toInputDate } from "../../lib/dates";
import type { Warehouse } from "../../lib/types";

const stockTransfers = "/items?tab=transfers";
const transferStatus = State.inventoryTransfer;
const transferLink = (id: number) => `/transfers/${id}`;
const itemLabel = (item: { name: string; sku: string }) => `${item.name} · ${item.sku}`;
const warehouseLabel = (warehouse: Pick<Warehouse, "name" | "code">) => `${warehouse.name} (${warehouse.code})`;
const touch = { minWidth: 44, minHeight: 44 };

type Transfer = {
  id: number; number: string; status: string; date: string; notes: string | null; createdBy: string;
  fromWarehouse: Pick<Warehouse, "name" | "code">;
  toWarehouse: Pick<Warehouse, "name" | "code">;
  shippedAt: string | null; receivedAt: string | null;
};
type TransferListRow = Transfer & { units: number };
type TransferDetail = Transfer & { lines: { id: number; item: { sku: string; name: string }; qty: number; serials: string[] }[] };
type AvailableItem = { id: number; name: string; sku: string; available: number; trackingMode: string; serials: string[] };
type FormLine = { key: number; itemId: string | null; qty: number | string; serials: string[] };
const newLine = (key: number): FormLine => ({ key, itemId: null, qty: 1, serials: [] });

function TransferBadge({ status }: { status: string }) {
  return status === transferStatus.SHIPPED
    ? <StatusPill status="OPEN" label="Shipped · in transit" />
    : <StatusPill status={status} />;
}

export function TransferWarehouseNotice() {
  return (
    <AlertBanner action={<Anchor component={Link} to="/settings?tab=places" className="pi-card-link">Warehouses & vendors</Anchor>}>
      Transfers need a second warehouse. Add another active warehouse.
    </AlertBanner>
  );
}

export function TransferList() {
  const list = useQuery({ queryKey: ["transfers"], queryFn: () => get<TransferListRow[]>("/transfers") });
  if (list.error) return <Problem error={list.error} retry={() => list.refetch()} />;
  return (
    <DataTable
      id="stock-transfers"
      variant="card"
      phoneInset
      label="Transfers"
      rows={list.data ?? []}
      rowKey={(row) => row.id}
      empty={list.data ? "No transfers yet." : <Loading />}
      to={(row) => transferLink(row.id)}
      columns={[
        { key: "number", label: "Transfer", primary: true, strong: true, render: (row) => row.number },
        { key: "date", label: "Date", render: (row) => formatDate(row.date) },
        { key: "from", label: "From", render: (row) => warehouseLabel(row.fromWarehouse) },
        { key: "to", label: "To", render: (row) => warehouseLabel(row.toWarehouse) },
        { key: "units", label: "Units", align: "right", render: (row) => row.units },
        { key: "status", label: "Status", render: (row) => <TransferBadge status={row.status} /> },
      ]}
      phoneGroup={(row) => ({ key: row.toWarehouse.code, label: warehouseLabel(row.toWarehouse) })}
      phone={(row) => ({
        title: row.number,
        meta: `${row.fromWarehouse.code} → ${row.toWarehouse.code} · ${formatDate(row.date)} · ${plural(row.units, "unit")}`,
        aside: <TransferBadge status={row.status} />,
      })}
    />
  );
}

function useTransferRefresh() {
  const queries = useQueryClient();
  return (changeStock: boolean) => Promise.all(
    (changeStock ? ["transfers", "transfer-stock", "valuation", "items", "inventory-movement", "books"] : ["transfers"])
      .map((key) => queries.invalidateQueries({ queryKey: [key] })),
  );
}

export function NewTransfer() {
  const navigate = useNavigate();
  const refresh = useTransferRefresh();
  const form = useBlurErrors();
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [date, setDate] = useState(() => toInputDate(new Date()));
  const [notes, setNotes] = useState("");
  const [receiveNow, setReceiveNow] = useState(false);
  const [lines, setLines] = useState<FormLine[]>([newLine(0)]);
  const nextKey = useRef(1);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const stock = useQuery({
    queryKey: ["transfer-stock", from],
    queryFn: () => get<AvailableItem[]>(`/transfers/available/${from}`),
    enabled: from !== null,
  });

  const fromError = from ? null : "Choose the source warehouse.";
  const toError = !to ? "Choose the destination warehouse." : to === from ? "Choose a different destination warehouse." : null;
  const dateError = date ? null : "Enter the transfer date.";
  const checkedLines = lines.map((line) => {
    const item = stock.data?.find((entry) => String(entry.id) === line.itemId);
    const duplicate = line.itemId && lines.some((other) => other.key !== line.key && other.itemId === line.itemId);
    const itemError = duplicate ? "Use one line per item." : item ? null : "Choose an item available at the source.";
    const qty = Number(line.qty);
    const qtyError = !Number.isInteger(qty) || qty <= 0 ? "Enter a positive whole quantity."
      : item && qty > item.available ? `Enter ${item.available} or less.` : null;
    const serialError = item?.trackingMode === "SERIAL" && qty > 0 && !qtyError
      && (line.serials.length !== qty || line.serials.some((serial) => !item.serials.includes(serial)))
      ? `Select ${qty} serial number(s) from the source warehouse.` : null;
    return { ...line, item, itemError, qtyError, serialError };
  });
  const updateLine = (key: number, values: Partial<FormLine>) =>
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...values } : line));
  const save = async () => {
    if (saving || !form.submit(!fromError && !toError && !dateError && checkedLines.every((line) => !line.itemError && !line.qtyError && !line.serialError))) return;
    setSaving(true);
    setSaveError("");
    try {
      const saved = await post<TransferDetail>("/transfers", {
        fromWarehouseId: Number(from), toWarehouseId: Number(to), date, notes, receiveNow,
        lines: lines.map((line) => ({ itemId: Number(line.itemId), qty: Number(line.qty), serials: line.serials })),
      });
      await refresh(receiveNow);
      navigate(transferLink(saved.id), { replace: true });
    } catch (error) {
      setSaveError((error as Error).message);
      await stock.refetch();
    } finally {
      setSaving(false);
    }
  };
  const warehouseOptions = warehouses.data?.map((warehouse) => ({ value: String(warehouse.id), label: warehouseLabel(warehouse) })) ?? [];
  return (
    <Stack gap="md">
      {warehouses.error ? <Problem error={warehouses.error} retry={() => warehouses.refetch()} /> : !warehouses.data ? <Loading /> : warehouses.data.length < 2 ? <TransferWarehouseNotice /> : (
        <form onSubmit={(event) => { event.preventDefault(); void save(); }} noValidate>
          <Stack gap="md">
            <section className="pi-card" style={{ background: "var(--canvas)", border: 0 }}>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <Select label="From warehouse" required data={warehouseOptions} value={from}
                  onChange={(value) => {
                    setFrom(value);
                    if (value && value === to) setTo(null);
                    setLines((current) => current.map((line) => ({ ...line, serials: [] })));
                  }}
                  onBlur={form.blur("from")} error={form.show("from", fromError)} />
                <Select label="To warehouse" required data={warehouseOptions.filter((option) => option.value !== from)} value={to} onChange={setTo}
                  onBlur={form.blur("to")} error={form.show("to", toError)} />
                <TextInput label="Date" type="date" required value={date} onChange={(event) => setDate(event.currentTarget.value)}
                  onBlur={form.blur("date")} error={form.show("date", dateError)} />
              </SimpleGrid>
            </section>
            {stock.error ? <Problem error={stock.error} retry={() => stock.refetch()} /> : null}
            <Stack gap="md">
              <Title order={2} size="md" fw={600}>Lines</Title>
              {stock.data?.length === 0 ? <AlertBanner tone="warn" action={null}>The source warehouse has no available stock to transfer.</AlertBanner> : null}
              {checkedLines.map((line, index) => (
                <Stack key={line.key} gap="xs">
                  <Group align="flex-start" wrap="wrap" gap="sm">
                    <Select flex="2 1 200px" label={`Item ${index + 1}`} searchable required
                      placeholder={from ? "Select an item" : "Choose a source first"}
                      data={stock.data?.map((item) => ({ value: String(item.id), label: itemLabel(item) })) ?? []}
                      value={line.itemId} onChange={(itemId) => updateLine(line.key, { itemId, serials: [] })}
                      onBlur={form.blur(`item-${line.key}`)} error={form.show(`item-${line.key}`, line.itemError)} />
                    <NumberInput flex="1 1 110px" label={`Quantity ${index + 1}`} required hideControls allowDecimal={false} allowNegative={false}
                      description={line.item ? `${line.item.available} available` : undefined}
                      value={line.qty} onChange={(qty) => updateLine(line.key, { qty })}
                      onBlur={form.blur(`qty-${line.key}`)} error={form.show(`qty-${line.key}`, line.qtyError)} />
                    {lines.length > 1 ? <ActionIcon mt="lg" variant="subtle" aria-label={`Remove line ${index + 1}`} style={touch}
                      onClick={() => setLines((current) => current.filter((entry) => entry.key !== line.key))}><IconTrash size={18} aria-hidden="true" /></ActionIcon> : null}
                  </Group>
                  {line.item?.trackingMode === "SERIAL" ? <MultiSelect label={`Serial numbers for ${line.item.sku}`} searchable required
                    data={line.item.serials} value={line.serials} onChange={(serials) => updateLine(line.key, { serials })}
                    onBlur={form.blur(`serials-${line.key}`)} error={form.show(`serials-${line.key}`, line.serialError)} /> : null}
                </Stack>
              ))}
              <Group><Button variant="light" style={touch} onClick={() => { const line = newLine(nextKey.current++); setLines((current) => [...current, line]); }}>Add line</Button></Group>
            </Stack>
            <Stack gap="sm">
              <Textarea label="Notes" value={notes} maxLength={2000} onChange={(event) => setNotes(event.currentTarget.value)} />
              <Checkbox label="Receive now" description="Move stock directly to the destination when you post." checked={receiveNow}
                onChange={(event) => setReceiveNow(event.currentTarget.checked)} />
            </Stack>
            {saveError ? <AlertBanner tone="error" action={null}>Transfer was not saved. {saveError}</AlertBanner> : null}
            <Group><Button type="submit" style={touch} loading={saving}>{receiveNow ? "Post transfer" : "Save draft"}</Button></Group>
          </Stack>
        </form>
      )}
    </Stack>
  );
}

export function TransferDocument() {
  const { id } = useParams();
  const queries = useQueryClient();
  const refresh = useTransferRefresh();
  const [working, setWorking] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const queryKey = ["transfer", id];
  const query = useQuery({ queryKey, queryFn: () => get<TransferDetail>(`/transfers/${id}`) });
  if (query.error) return <Problem error={query.error} retry={() => query.refetch()} />;
  if (!query.data) return <Loading />;
  const transfer = query.data;
  const units = transfer.lines.reduce((sum, line) => sum + line.qty, 0);
  const move = async (action: "ship" | "receive" | "cancel") => {
    if (working) return;
    setWorking(action);
    setActionError("");
    try {
      queries.setQueryData(queryKey, await post<TransferDetail>(`/transfers/${id}/${action}`, {}));
      await refresh(action !== "cancel");
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setWorking(null);
    }
  };
  const actions = transfer.status === transferStatus.DRAFT ? (
    <Group gap="xs">
      <Button style={touch} loading={working === "ship"} disabled={working !== null && working !== "ship"} onClick={() => void move("ship")}>Ship</Button>
      <Button style={touch} variant="default" loading={working === "cancel"} disabled={working !== null && working !== "cancel"} onClick={() => void move("cancel")}>Cancel draft</Button>
    </Group>
  ) : transfer.status === transferStatus.SHIPPED ? (
    <Group><Button style={touch} loading={working === "receive"} onClick={() => void move("receive")}>Receive</Button></Group>
  ) : null;
  const subtitle = [
    formatDate(transfer.date),
    `Created by ${transfer.createdBy}`,
    transfer.shippedAt ? `Shipped ${formatDate(transfer.shippedAt)}` : null,
    transfer.receivedAt ? `Received ${formatDate(transfer.receivedAt)}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className="pi-pilot">
      <Stack gap="md">
        <title>{transfer.number} · Profit.Doctor</title>
        <PageHeader back={{ to: stockTransfers, label: "Stock" }} title={transfer.number}
          subtitle={subtitle} action={<Group gap="xs" wrap="wrap">{actions}<TransferBadge status={transfer.status} /></Group>} />
        <div className="pi-kpis">
          <KpiCard label="From" value={warehouseLabel(transfer.fromWarehouse)} />
          <KpiCard label="To" value={warehouseLabel(transfer.toWarehouse)} />
          <KpiCard label="Units" value={plural(units, "unit")} />
        </div>
        {actionError ? <AlertBanner tone="error" action={null}>Transfer was not changed. {actionError}</AlertBanner> : null}
        <Stack gap="xs">
          <div>
            <Title order={2} size="md" fw={600}>Lines</Title>
            {transfer.notes ? <Text size="sm" c="dimmed">{transfer.notes}</Text> : null}
          </div>
          <DataTable
            variant="card"
            label="Transfer lines"
            rows={transfer.lines}
            rowKey={(line) => line.id}
            phoneInset
            empty="No lines on this transfer."
            columns={[
              { key: "item", label: "Item", primary: true, strong: true, render: (line) => itemLabel(line.item) },
              { key: "qty", label: "Quantity", width: 110, align: "right", strong: true, render: (line) => line.qty },
              { key: "serials", label: "Serial numbers", minWidth: 160, render: (line) => line.serials.join(", ") || "—" },
            ]}
            phone={(line) => ({
              title: line.item.name,
              meta: [line.item.sku, line.serials.join(", ")].filter(Boolean).join(" · "),
              aside: <span className="fig">{line.qty}</span>,
            })}
          />
        </Stack>
      </Stack>
    </div>
  );
}
