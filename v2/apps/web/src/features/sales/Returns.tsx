import { Alert, Anchor, Button, Card, Checkbox, Group, NumberInput, Select, SimpleGrid, Stack, Table, Text, Textarea, TextInput, Title } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PageTabPanel, PageTabs, usePageTab } from "../../components/PageTabs";
import { PullToRefresh } from "../../components/PhoneList";
import { DataTable } from "../../components/DataTable";
import { useBlurErrors } from "../../components/form";
import { HoldToConfirmButton } from "../../components/kitchen/HoldToConfirmButton";
import { formatDate, Loading, Money, PageHeader, Problem, Stat, StatusBadge, toastOk, usd } from "../../components/ui";
import { get, post } from "../../lib/api";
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
  taxCents: number;
  lines: { id: number; item?: ReturnItem; qty: number; qtyFromCustody: number; serials: string[]; amountCents: number; costCents: number }[];
};

export function SalesReturns() {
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
  return (
    <PullToRefresh onRefresh={returns.refetch}>
    <Stack>
      <PageHeader title="Returns" />
      <PageTabs tabs={tabs} {...selection} label="Return views">
      <PageTabPanel value={selection.value} className="tab-fade">
      {returns.error ? <Problem error={returns.error} retry={() => void returns.refetch()} /> : !returns.data ? <Loading /> : (
        <DataTable
          id="sales-returns"
          label="Sales returns"
          rows={returns.data.filter((doc) => selection.value === "all" || doc.status.toLowerCase() === selection.value)}
          rowKey={(doc) => doc.id}
          to={(doc) => `/sales/returns/${doc.id}`}
          empty={selection.value !== "all" ? "No returns in this view." : <>No returns yet. Open a posted invoice from <Anchor component={Link} to="/sales/invoices?tab=all">Invoices</Anchor> and choose Return items.</>}
          columns={[
            { key: "number", label: "Return", primary: true, strong: true, render: (doc) => doc.number },
            { key: "invoice", label: "Invoice", render: (doc) => doc.invoice.number },
            { key: "customer", label: "Customer", render: (doc) => doc.invoice.customer.name },
            { key: "date", label: "Date", render: (doc) => formatDate(doc.returnDate) },
            { key: "status", label: "Status", render: (doc) => <StatusBadge status={doc.status} /> },
            { key: "credit", label: "Credit", align: "right", render: (doc) => <Money cents={doc.totalCents} /> },
          ]}
          phoneGroup={(doc) => ({ key: doc.invoice.customer.id, label: doc.invoice.customer.name })}
          phone={(doc, grouped) => ({
            title: grouped ? doc.number : `${doc.number} · ${doc.invoice.customer.name}`,
            meta: <span>{formatDate(doc.returnDate)} · {doc.status.toLowerCase()}</span>,
            aside: <Money cents={doc.totalCents} />,
          })}
        />
      )}
      </PageTabPanel>
      </PageTabs>
    </Stack>
    </PullToRefresh>
  );
}

type Returnable = {
  id: number;
  number: string;
  invoiceDate: string;
  today: string;
  warehouseId?: number;
  shippingCents: number;
  taxCents: number;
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
  const [refundCharges, setRefundCharges] = useState(false);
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
      custody: Number.isInteger(choice.custody) && choice.custody >= 0 && choice.custody <= line.custodyQty ? null : `Enter 0 to ${line.custodyQty} custodial units.`,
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
        warehouseId: Number(warehouseId), reason: reason.trim(), returnDate: date, refundCharges,
        lines: quantities.filter(({ qty }) => qty > 0).map(({ line, qty, choice, serials }) => ({
          invoiceLineId: line.id, qty, qtyFromCustody: choice.custody, serials,
        })),
      });
      await queryClient.invalidateQueries({ queryKey: ["sales-returns"] });
      await queryClient.invalidateQueries({ queryKey: ["customer-invoice", String(invoice.id)] });
      navigate(`/sales/returns/${doc.id}`);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };
  const invoiceLink = { to: `/sales/invoices/${invoice.id}`, label: invoice.number };
  return (
    <Stack gap="lg">
      <PageHeader title="Return items" back={invoiceLink} subtitle={`Invoice ${invoice.number}`} />
      {eligible.length === 0 ? <Text c="dimmed">This invoice has no units available to return. <Anchor component={Link} to="/sales/invoices?tab=all">Browse invoices</Anchor></Text> : (
        <form noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <Stack gap="lg">
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Select label="Receive into" withAsterisk value={warehouseId} onChange={setWarehouseId}
                data={warehouses.map((w) => ({ value: String(w.id), label: w.name }))}
                onBlur={blur.blur("warehouse")} error={blur.show("warehouse", errors.warehouse)} />
              <TextInput type="date" label="Return date" withAsterisk value={date} min={invoice.invoiceDate} max={invoice.today}
                onChange={(event) => setDate(event.currentTarget.value)} onBlur={blur.blur("date")} error={blur.show("date", errors.date)} />
            </SimpleGrid>
            <Textarea label="Reason" withAsterisk value={reason} maxLength={2000} onChange={(event) => setReason(event.currentTarget.value)}
              onBlur={blur.blur("reason")} error={blur.show("reason", errors.reason)} />
            {quantities.map(({ line, choice, qty, problems }) => (
              <Card withBorder className="section" key={line.id}>
                <Title order={3}>{line.item?.sku} · {line.item?.name}</Title>
                <SimpleGrid cols={{ base: 1, sm: 2 }} mt="sm">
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
              <Alert color="orange" role="alert">Enter a quantity for at least one item.</Alert>
            ) : null}
            {invoice.shippingCents !== 0 || invoice.taxCents !== 0 ? (
              <Checkbox label="Credit a proportional share of shipping and sales tax" checked={refundCharges}
                onChange={(event) => setRefundCharges(event.currentTarget.checked)} />
            ) : null}
            {error ? <Alert color="orange" title="Draft was not saved">{error}</Alert> : null}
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
  const wide = useMediaQuery("(min-width: 1100px)");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (record.error) return <Problem error={record.error} retry={() => void record.refetch()} />;
  if (!record.data) return <Loading />;
  const doc = record.data;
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
  const actions = (
    <>
      {error ? <Alert color="orange" title="Return was not changed">{error}</Alert> : null}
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
    </>
  );
  return (
    <Stack gap="lg">
      <title>{doc.number} · ProfitIndex</title>
      <PageHeader title={doc.number} back={{ to: "/sales/returns", label: "Returns" }}
        subtitle={`Returned ${formatDate(doc.returnDate)}`}
        action={<StatusBadge status={doc.status} />} />
      <Text size="sm" c="dimmed">{doc.invoice.customer.name} · {doc.warehouse.name}</Text>
      <div className="detail-grid">
        <aside className="detail-aside" aria-label="Return summary">
          <div>
            <div className="stat-label">Source invoice</div>
            <Anchor className="fact-link" component={Link} to={`/sales/invoices/${doc.invoice.id}`}>{doc.invoice.number}</Anchor>
          </div>
          <Stat label="Total credit" value={usd(doc.totalCents)} />
          <Stack gap="xs">
            <Group justify="space-between"><Text size="sm">Subtotal</Text><Money cents={doc.subtotalCents} /></Group>
            <Group justify="space-between"><Text size="sm">Shipping &amp; handling credit</Text><Money cents={doc.shippingCents} /></Group>
            <Group justify="space-between"><Text size="sm">Sales tax credit</Text><Money cents={doc.taxCents} /></Group>
          </Stack>
          {wide ? actions : null}
        </aside>
        <div className="detail-main">
          <Text>{doc.reason}</Text>
          <Table className="detail-line-table">
              <Table.Thead><Table.Tr><Table.Th>Item</Table.Th><Table.Th ta="right">From custody</Table.Th><Table.Th ta="right">From shipped</Table.Th><Table.Th ta="right">Credit</Table.Th><Table.Th ta="right">Stock value</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {doc.lines.map((line) => (
                  <Table.Tr key={line.id}>
                    <Table.Td>
                      <Stack gap="xs">
                        <Text inherit>{line.item ? `${line.item.sku} · ${line.item.name}` : "—"}</Text>
                        {line.serials.length ? <Text size="sm" c="dimmed">{line.serials.join(", ")}</Text> : null}
                      </Stack>
                    </Table.Td>
                    <Table.Td ta="right">{line.qtyFromCustody}</Table.Td>
                    <Table.Td ta="right">{line.qty - line.qtyFromCustody}</Table.Td>
                    <Table.Td ta="right"><Money cents={line.amountCents} /></Table.Td>
                    <Table.Td ta="right"><Money cents={line.costCents} /></Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
          </Table>
          {!wide ? actions : null}
        </div>
      </div>
    </Stack>
  );
}
