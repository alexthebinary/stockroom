import { Anchor, Button, Group, NumberInput, Select, SimpleGrid, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertBanner, Card, KpiCard } from "../../components/Card";
import { PageTabPanel, PageTabs, usePageTab } from "../../components/PageTabs";
import { PullToRefresh } from "../../components/PhoneList";
import { DataTable } from "../../components/DataTable";
import { matchesListSearch } from "../../components/ListToolbar";
import { useBlurErrors } from "../../components/form";
import { HoldToConfirmButton } from "../../components/kitchen/HoldToConfirmButton";
import { StatusPill } from "../../components/StatusPill";
import { formatDate, Loading, Money, PageHeader, plural, Problem, toastOk, usd } from "../../components/ui";
import { get, patch, post } from "../../lib/api";
import { CustomerReturnsWaiting } from "../receive/ReturnWaiting";
import type { Warehouse } from "../../lib/types";

type ReturnItem = { sku: string; name: string; trackingMode: string };
type ReturnSummary = {
  id: number;
  number: string;
  status: string;
  returnDate: string;
  totalCents: number;
  invoice: { id: number; number: string; customer: { id: number; name: string } };
  warehouse: { name: string };
};
type ReturnDetail = ReturnSummary & {
  reason: string;
  subtotalCents: number;
  shippingCents: number;
  shippingOverride?: boolean;
  taxCents: number;
  lines: { id: number; item?: ReturnItem; qty: number; qtyFromCustody: number; qtyReceived?: number; serials: string[]; amountCents: number; costCents: number }[];
};

/** Shipped units still parked until a warehouse receipt. Missing qtyReceived matches returns already put away. */
function unitsWaitingToReceive(line: ReturnDetail["lines"][number]) {
  const received = line.qtyReceived ?? Math.max(0, line.qty - line.qtyFromCustody);
  return Math.max(0, line.qty - line.qtyFromCustody - received);
}

export function SalesReturns() {
  const [search, setSearch] = useState("");
  const returns = useQuery({ queryKey: ["sales-returns"], queryFn: () => get<ReturnSummary[]>("/sales-returns") });
  const tabs = [
    { value: "all", label: "All" },
    { value: "draft", label: "Draft" },
    { value: "posted", label: "Posted" },
    { value: "void", label: "Void" },
  ].map((tab) => ({
    ...tab,
    count: returns.data?.filter((doc) => tab.value === "all" || doc.status.toLowerCase() === tab.value).length,
  }));
  const selection = usePageTab(tabs, "all");
  const rows = returns.data?.filter((doc) =>
    (selection.value === "all" || doc.status.toLowerCase() === selection.value)
    && matchesListSearch(search, doc.number, doc.invoice.number, doc.invoice.customer.name));
  return (
    <div className="pi-pilot">
    <PullToRefresh onRefresh={returns.refetch}>
    <Stack gap="md">
      <PageHeader title="Returns" subtitle={returns.data ? `${plural(returns.data.length, "return")}. Credits against posted invoices.` : "Credits against posted invoices."} />
      <section className="pi-bills-list">
      <PageTabs tabs={tabs} {...selection} label="Return views">
      {(viewSwitch) => returns.error || !rows ? (
        <>
          {viewSwitch}
          <PageTabPanel value={selection.value} className="tab-fade">
            {returns.error ? <Problem error={returns.error} retry={() => void returns.refetch()} /> : <Loading />}
          </PageTabPanel>
        </>
      ) : (
        <DataTable
          variant="card"
          id="sales-returns"
          tabPanel={selection.value}
          listToolbar={{
            label: "Filter returns",
            viewSwitch,
            search: { label: "Search returns", placeholder: "Return number, invoice or customer", value: search, onChange: setSearch },
            count: { shown: rows.length, total: returns.data?.length, noun: "return" },
            clear: search ? () => setSearch("") : undefined,
          }}
          label="Sales returns"
          rows={rows}
          rowKey={(doc) => doc.id}
          to={(doc) => `/sales/returns/${doc.id}`}
          empty={search.trim() ? "No returns match this search." : selection.value !== "all" ? "No returns in this view." : <>No returns yet. Open a posted invoice from <Anchor component={Link} to="/sales/invoices?tab=all">Invoices</Anchor> and choose Return items.</>}
          columns={[
            { key: "number", label: "Return", primary: true, strong: true, render: (doc) => doc.number },
            { key: "invoice", label: "Invoice", render: (doc) => doc.invoice.number },
            { key: "customer", label: "Customer", render: (doc) => doc.invoice.customer.name },
            { key: "date", label: "Date", render: (doc) => formatDate(doc.returnDate) },
            { key: "status", label: "Status", render: (doc) => doc.status },
            { key: "credit", label: "Credit", align: "right", render: (doc) => <Money cents={doc.totalCents} /> },
          ]}
          phoneGroup={(doc) => ({ key: doc.invoice.customer.id, label: doc.invoice.customer.name })}
          phone={(doc, grouped) => ({
            title: grouped ? doc.number : `${doc.number} · ${doc.invoice.customer.name}`,
            meta: <span>{formatDate(doc.returnDate)} · {doc.invoice.number}</span>,
            aside: <><Money cents={doc.totalCents} /><StatusPill status={doc.status} /></>,
          })}
        />
      )}
      </PageTabs>
      </section>
    </Stack>
    </PullToRefresh>
    </div>
  );
}

type Returnable = {
  id: number;
  number: string;
  invoiceDate: string;
  today: string;
  warehouseId?: number;
  lines: { id: number; item?: ReturnItem; reason: string | null; shippedQty: number; custodyQty: number }[];
};
type Selection = { shipped: number; custody: number; serials: string };
const emptySelection: Selection = { shipped: 0, custody: 0, serials: "" };
const splitSerials = (text: string) => text.split(/[\n,]/).map((serial) => serial.trim()).filter(Boolean);
export const returnableUnits = (line: Returnable["lines"][number]) => line.reason ? 0 : line.shippedQty + line.custodyQty;

export function useReturnableInvoice(id: string | undefined, enabled = true) {
  return useQuery({ queryKey: ["returnable", id], queryFn: () => get<Returnable>(`/customer-invoices/${id}/returnable`), enabled: Boolean(id) && enabled });
}

export function NewSalesReturn() {
  const { id } = useParams();
  const invoice = useReturnableInvoice(id);
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const error = invoice.error ?? warehouses.error;
  if (error) return <Problem error={error} retry={() => { void invoice.refetch(); void warehouses.refetch(); }} />;
  if (!invoice.data || !warehouses.data) return <Loading />;
  return <ReturnForm key={invoice.data.id} invoice={invoice.data} warehouses={warehouses.data} />;
}

function ReturnForm({ invoice, warehouses }: { invoice: Returnable; warehouses: Warehouse[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const blur = useBlurErrors();
  const [warehouseId, setWarehouseId] = useState(warehouses.find((w) => w.id === invoice.warehouseId)?.id.toString() ?? null);
  const [date, setDate] = useState(invoice.today);
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState<Record<number, Selection>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const select = (id: number, patch: Partial<Selection>) =>
    setSelected((previous) => ({ ...previous, [id]: { ...(previous[id] ?? emptySelection), ...patch } }));
  const eligible = invoice.lines.filter((line) => returnableUnits(line) > 0);
  const quantities = eligible.map((line) => {
    const choice = selected[line.id] ?? emptySelection;
    const qty = choice.shipped + choice.custody;
    const serials = splitSerials(choice.serials);
    const problems = {
      shipped: Number.isInteger(choice.shipped) && choice.shipped >= 0 && choice.shipped <= line.shippedQty ? null : `Enter 0 to ${line.shippedQty} shipped units.`,
      custody: Number.isInteger(choice.custody) && choice.custody >= 0 && choice.custody <= line.custodyQty ? null : `Enter 0 to ${line.custodyQty} units from customer custody.`,
      serials: line.item?.trackingMode === "SERIAL" && qty > 0 && (serials.length !== qty || new Set(serials).size !== qty)
        ? `Enter ${qty} unique serial numbers.` : null,
    };
    return { line, choice, qty, serials, problems };
  });
  const missingLines = quantities.every((entry) => entry.qty === 0);
  const errors = {
    warehouse: warehouseId ? null : "Choose the warehouse receiving the goods.",
    date: date && date >= invoice.invoiceDate && date <= invoice.today ? null : "Choose a date between the invoice date and today.",
    reason: reason.trim() ? null : "Enter the reason for the return.",
  };
  const save = async () => {
    if (saving || !blur.submit(!missingLines && Object.values(errors).every((value) => value === null) &&
        quantities.every(({ problems }) => Object.values(problems).every((value) => value === null)))) return;
    setSaving(true);
    setError(undefined);
    try {
      const doc = await post<ReturnSummary>(`/customer-invoices/${invoice.id}/returns`, {
        warehouseId: Number(warehouseId), reason: reason.trim(), returnDate: date,
        lines: quantities.filter(({ qty }) => qty > 0).map(({ line, qty, choice, serials }) => ({
          invoiceLineId: line.id, qty, qtyFromCustody: choice.custody, serials,
        })),
      });
      await queryClient.invalidateQueries({ queryKey: ["sales-returns"] });
      await queryClient.invalidateQueries({ queryKey: ["customer-invoice", String(invoice.id)] });
      navigate(`/sales/returns/${doc.id}`, { replace: true });
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Stack gap="md">
      <Text c="dimmed" size="sm">Invoice {invoice.number}</Text>
      {eligible.length === 0 ? <Text c="dimmed">This invoice has no units available to return. <Anchor component={Link} to="/sales/invoices?tab=all">Browse invoices</Anchor></Text> : (
        <form noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <Stack gap="md">
            <Card title="Where and when">
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <Select label="Receive into" withAsterisk value={warehouseId} onChange={setWarehouseId}
                  data={warehouses.map((w) => ({ value: String(w.id), label: w.name }))}
                  onBlur={blur.blur("warehouse")} error={blur.show("warehouse", errors.warehouse)} />
                <TextInput type="date" label="Return date" withAsterisk value={date} min={invoice.invoiceDate} max={invoice.today}
                  onChange={(event) => setDate(event.currentTarget.value)} onBlur={blur.blur("date")} error={blur.show("date", errors.date)} />
              </SimpleGrid>
              <Textarea mt="sm" label="Reason" withAsterisk value={reason} maxLength={2000} onChange={(event) => setReason(event.currentTarget.value)}
                onBlur={blur.blur("reason")} error={blur.show("reason", errors.reason)} />
            </Card>
            {quantities.map(({ line, choice, qty, problems }) => (
              <Card title={<>{line.item?.sku} · {line.item?.name}</>} key={line.id}>
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  {line.custodyQty > 0 ? <NumberInput label="From customer custody" description={`${line.custodyQty} available`}
                    value={choice.custody} min={0} max={line.custodyQty} allowDecimal={false} hideControls
                    onChange={(value) => select(line.id, { custody: Number(value) })}
                    onBlur={blur.blur(`custody-${line.id}`)} error={blur.show(`custody-${line.id}`, problems.custody)} /> : null}
                  {line.shippedQty > 0 ? <NumberInput label="From shipped units" description={`${line.shippedQty} available`}
                    value={choice.shipped} min={0} max={line.shippedQty} allowDecimal={false} hideControls
                    onChange={(value) => select(line.id, { shipped: Number(value) })}
                    onBlur={blur.blur(`shipped-${line.id}`)} error={blur.show(`shipped-${line.id}`, problems.shipped)} /> : null}
                </SimpleGrid>
                {line.item?.trackingMode === "SERIAL" && qty > 0 ? (
                  <Textarea mt="sm" label="Serial numbers" description="Enter one serial number per line." value={choice.serials}
                    onChange={(event) => select(line.id, { serials: event.currentTarget.value })}
                    onBlur={blur.blur(`serials-${line.id}`)} error={blur.show(`serials-${line.id}`, problems.serials)} />
                ) : null}
              </Card>
            ))}
            {blur.show("lines", missingLines && "Enter a quantity for at least one item.") ? (
              <AlertBanner tone="error" action={null}>Enter a quantity for at least one item.</AlertBanner>
            ) : null}
            {error ? <AlertBanner tone="error" action={null}>Draft was not saved. {error}</AlertBanner> : null}
            <Group><Button type="submit" loading={saving}>Save draft</Button></Group>
          </Stack>
        </form>
      )}
      {invoice.lines.filter((line) => line.reason).map((line) => (
        <Text key={line.id} size="sm" c="dimmed">{line.item?.name ? `${line.item.name} · ` : ""}{line.reason}</Text>
      ))}
    </Stack>
  );
}

export function SalesReturnDetail() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const record = useQuery({ queryKey: ["sales-return", id], queryFn: () => get<ReturnDetail>(`/sales-returns/${id}`) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (record.error) return <Problem error={record.error} retry={() => void record.refetch()} />;
  if (!record.data) return <Loading />;
  const doc = record.data;
  const waiting = doc.status === "POSTED" ? doc.lines.some((line) => unitsWaitingToReceive(line) > 0) : false;
  const act = async (action: "post" | "void") => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const saved = await post<ReturnDetail>(`/sales-returns/${doc.id}/${action}`);
      queryClient.setQueryData(["sales-return", id], saved);
      toastOk(`${doc.number} ${action === "post" ? "posted" : "voided"}`);
      await queryClient.invalidateQueries();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pi-pilot">
    <Stack gap="md">
      <title>{doc.number} · Profit.Doctor</title>
      <PageHeader title={doc.number} back={{ to: "/sales/returns", label: "Returns" }}
        subtitle={`Returned ${formatDate(doc.returnDate)}`}
        action={<StatusPill status={doc.status} />} />
      <Text size="sm" c="dimmed">{doc.invoice.customer.name} · {doc.warehouse.name}</Text>
      {waiting ? <Text size="sm">Waiting for warehouse receipt</Text> : null}
      {waiting ? <CustomerReturnsWaiting returnId={doc.id} /> : null}
      <div className="pi-kpis">
        <KpiCard label="Total credit" value={usd(doc.totalCents)} />
      </div>
      <Card title="Related documents">
        <Anchor component={Link} to={`/sales/invoices/${doc.invoice.id}`}>Source invoice {doc.invoice.number}</Anchor>
      </Card>
      <Card title="Credit">
        <Stack gap="sm">
          <Group justify="space-between"><Text size="sm">Subtotal</Text><Money cents={doc.subtotalCents} /></Group>
          {doc.status === "DRAFT" ? <ShippingCredit doc={doc} /> : (
            <Group justify="space-between"><Text size="sm">Shipping &amp; handling credit</Text><Money cents={doc.shippingCents} /></Group>
          )}
          <Group justify="space-between"><Text size="sm">Sales tax credit</Text><Money cents={doc.taxCents} /></Group>
          {error ? <AlertBanner tone="error" action={null}>Return was not changed. {error}</AlertBanner> : null}
          {doc.status !== "VOID" ? (
            <Group>
              {doc.status === "DRAFT" ? (
                <HoldToConfirmButton busy={busy} onConfirm={() => void act("post")} confirmed="Posting…">Hold to post return</HoldToConfirmButton>
              ) : null}
              <HoldToConfirmButton busy={busy} tone="danger" duration={1400} onConfirm={() => void act("void")} confirmed="Voiding…">
                {doc.status === "DRAFT" ? "Hold to void draft" : "Hold to void return"}
              </HoldToConfirmButton>
            </Group>
          ) : null}
        </Stack>
      </Card>
      <Card title="Reason">
        <Text>{doc.reason}</Text>
      </Card>
      <Card title="Returned items">
        <DataTable
          variant="card"
          label="Returned items"
          rows={doc.lines}
          rowKey={(line) => line.id}
          empty="No items on this return."
          columns={[
            { key: "item", label: "Item", primary: true, render: (line) => {
              const pending = doc.status === "POSTED" ? unitsWaitingToReceive(line) : 0;
              return (
              <Stack gap="xs">
                <Text inherit>{line.item ? `${line.item.sku} · ${line.item.name}` : "—"}</Text>
                {pending > 0 ? <Text size="sm">Waiting to be received: {pending}</Text> : null}
                {line.serials.length ? <Text size="sm" c="dimmed">{line.serials.join(", ")}</Text> : null}
              </Stack>
              );
            } },
            { key: "custody", label: "From custody", align: "right", width: 120, render: (line) => line.qtyFromCustody },
            { key: "shipped", label: "From shipped", align: "right", width: 130, render: (line) => line.qty - line.qtyFromCustody },
            { key: "credit", label: "Credit", align: "right", width: 120, render: (line) => <Money cents={line.amountCents} /> },
            { key: "stock", label: "Stock value", align: "right", width: 130, render: (line) => <Money cents={line.costCents} /> },
          ]}
          phone={(line) => {
            const pending = doc.status === "POSTED" ? unitsWaitingToReceive(line) : 0;
            return {
            title: line.item ? `${line.item.sku} · ${line.item.name}` : "—",
            meta: <>From custody {line.qtyFromCustody} · from shipped {line.qty - line.qtyFromCustody}{pending > 0 ? ` · Waiting to be received: ${pending}` : ""}{line.serials.length ? ` · ${line.serials.join(", ")}` : null}</>,
            aside: <Money cents={line.amountCents} strong />,
            };
          }}
        />
      </Card>
    </Stack>
    </div>
  );
}

/** Draft only: the prorated share is the default; a person may type another amount when the refund terms differ. */
function ShippingCredit({ doc }: { doc: ReturnDetail }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState<number | string>(doc.shippingCents / 100);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const cents = typeof value === "number" ? Math.round(value * 100) : Number.NaN;
  const changed = Number.isFinite(cents) && cents !== doc.shippingCents;
  const save = async (shippingCents: number | null) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const saved = await patch<ReturnDetail>(`/sales-returns/${doc.id}/shipping`, { shippingCents });
      queryClient.setQueryData(["sales-return", String(doc.id)], saved);
      setValue(saved.shippingCents / 100);
      toastOk("Shipping credit saved");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap={4}>
      <Group justify="space-between" align="flex-end" wrap="nowrap">
        <NumberInput
          label="Shipping & handling credit"
          description={doc.shippingOverride ? "Typed amount. Sales tax credit follows it." : "Prorated share of the invoice's shipping. Type another amount if the refund differs."}
          prefix="$" decimalScale={2} fixedDecimalScale min={0} allowNegative={false} hideControls
          value={value} onChange={setValue} disabled={busy}
          onKeyDown={(event) => { if (event.key === "Enter" && changed) void save(cents); }}
          error={error}
          style={{ flex: 1, maxWidth: 360 }}
        />
        <Group gap="xs">
          <Button variant="light" disabled={!changed} loading={busy} onClick={() => void save(cents)}>Save</Button>
          {doc.shippingOverride ? <Button variant="subtle" disabled={busy} onClick={() => void save(null)}>Use prorated</Button> : null}
        </Group>
      </Group>
    </Stack>
  );
}
