import { ActionIcon, Anchor, Button, Checkbox, Group, Modal, NumberInput, Select, SimpleGrid, Stack, Table, Text, Textarea, TextInput } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconChevronDown, IconChevronUp, IconPlus, IconTrash } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AgingList, AgingSummary, type AgingEntry, type AgingParty } from "../../components/AgingList";
import { AlertBanner, Card, KpiCard } from "../../components/Card";
import { useFormLink } from "../../components/FormSheet";
import { PullToRefresh } from "../../components/PhoneList";
import { orderLifecycleTabs, PageTabPanel, PageTabs, usePageTab } from "../../components/PageTabs";
import { DataTable } from "../../components/DataTable";
import { PasteLinesModal, type PastedLine } from "../../components/PasteLines";
import { matchesListSearch } from "../../components/ListToolbar";
import { useBlurErrors } from "../../components/form";
import { HoldToConfirmButton } from "../../components/kitchen/HoldToConfirmButton";
import { StatusPill } from "../../components/StatusPill";
import { formatDate, Loading, Money, PageHeader, plural, Problem, toastErr, toastOk, usd } from "../../components/ui";
import { get, post, put } from "../../lib/api";
import type { Item, Warehouse } from "../../lib/types";
import { REFUND_METHODS, canRecordRefund, refundMethodLabel, refundPayload } from "./refundMethods";
import { returnableUnits, useReturnableInvoice } from "./Returns";
import { changeBundle, expandBundles, newBundlePick, pickableBundles, type BundlePick } from "./salesBundle";

const addressFields = [
  ["line1", "Address line 1"], ["line2", "Address line 2"], ["city", "City"],
  ["region", "State / region"], ["postalCode", "Postal code"], ["country", "Country"],
] as const;
type Address = Partial<Record<(typeof addressFields)[number][0], string | null>>;
type Addresses = { billingAddress: Address | null; shippingAddress: Address | null };
type CustomerAddresses = Addresses & { shippingSameAsBilling: boolean | null };
type Customer = CustomerAddresses & { id: number; name: string; termsDays: number };
const emptyAddresses: CustomerAddresses = { billingAddress: null, shippingAddress: null, shippingSameAsBilling: null };
type InvoiceLink = { id: number; number: string };
type CustomerPayment = { id: number; number: string; amountCents: number; paidAt: string; method: string; invoice?: InvoiceLink };
type CustomerRefund = {
  id: number; number: string; status: string; version: number; amountCents: number; refundedAt: string; method: string;
  appliedCents?: number;
  allocations?: { invoice: InvoiceLink; amountCents: number }[];
};
type CustomerDetail = Customer & { creditCents: number; payments: CustomerPayment[]; refunds: CustomerRefund[] };
type SalesLine = {
  id: number;
  itemId: number;
  qtyOrdered: number;
  unitPriceCents: number;
  qtyShipped: number;
  qtyInvoiced: number;
  qtyReturnedFromCustody?: number;
  /** AVCO pool quantity for this item. Absent on older payloads. */
  qtyAvailableCosted?: number;
  item?: { sku: string; name: string };
};
type InvoiceSummary = { id: number; number: string; status: string; totalCents: number; paidCents: number; openCents: number; dueDate: string };
type SalesOrder = {
  id: number;
  number: string;
  customerId: number | null;
  customer?: Customer | null;
  warehouseId: number;
  warehouse?: Warehouse | null;
  billAndHold?: boolean | null;
  lifecycle: string;
  invoicingStatus: string;
  paymentStatus: string;
  shippingStatus: string;
  notes: string | null;
  version: number;
  createdAt: string;
  createdBy: string;
  lines: SalesLine[];
  subtotalCents: number;
  shippingCents: number;
  taxRatePct: number;
  taxCents: number;
  totalCents: number;
  invoices?: InvoiceSummary[];
};
type Invoice = InvoiceSummary & Addresses & {
  subtotalCents: number;
  shippingCents: number;
  taxRatePct: number;
  taxCents: number;
  customer?: Customer | null;
  salesOrder?: { id: number; number: string } | null;
  termsDays: number;
  invoiceDate: string;
  lines: { id: number; qty: number; unitPriceCents: number; amountCents: number; item?: { sku: string; name: string } | null }[];
  salesReturns?: { id: number; number: string; status: string; totalCents: number }[];
  payments: CustomerPayment[];
  refunds?: CustomerRefund[];
  creditCents?: number;
};

function AddressFields({ label, value, onChange }: { label: string; value: Address | null; onChange: (value: Address) => void }) {
  return (
    <Stack gap="xs" role="group" aria-label={label}>
      <Text fw={600}>{label}</Text>
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
        {addressFields.map(([field, caption]) => (
          <TextInput key={field} label={caption} maxLength={200} value={value?.[field] ?? ""} onChange={(event) => onChange({ ...value, [field]: event.currentTarget.value })} />
        ))}
      </SimpleGrid>
    </Stack>
  );
}

function CustomerAddressFields({ value, onChange }: { value: CustomerAddresses; onChange: (value: CustomerAddresses) => void }) {
  return (
    <Stack gap="sm">
      <AddressFields label="Billing address" value={value.billingAddress} onChange={(billingAddress) => onChange({ ...value, billingAddress })} />
      <Checkbox label="Shipping same as billing" checked={value.shippingSameAsBilling ?? false} onChange={(event) => onChange({ ...value, shippingSameAsBilling: event.currentTarget.checked })} />
      {!value.shippingSameAsBilling ? <AddressFields label="Shipping address" value={value.shippingAddress} onChange={(shippingAddress) => onChange({ ...value, shippingAddress })} /> : null}
    </Stack>
  );
}

function CustomerEditor({ customer, onSaved }: { customer?: Customer; onSaved: (customer: Customer) => void }) {
  const [name, setName] = useState(customer?.name ?? "");
  const [addresses, setAddresses] = useState<CustomerAddresses>(customer ? {
    billingAddress: customer.billingAddress, shippingAddress: customer.shippingAddress, shippingSameAsBilling: customer.shippingSameAsBilling,
  } : emptyAddresses);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const save = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      const body = { ...addresses, name };
      const saved = customer ? await put<Customer>(`/customers/${customer.id}`, body) : await post<Customer>("/customers", body);
      await queryClient.invalidateQueries();
      onSaved(saved);
      toastOk(customer ? "Customer saved" : "Customer created");
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Stack gap="sm">
        <TextInput label="Customer name" required maxLength={200} value={name} onChange={(event) => setName(event.currentTarget.value)} />
        <CustomerAddressFields value={addresses} onChange={setAddresses} />
        <Group justify="flex-end"><Button type="submit" loading={busy} disabled={!name.trim()}>{customer ? "Save customer" : "Create customer"}</Button></Group>
      </Stack>
    </form>
  );
}

function CustomerBook({ opened, onClose, defaultCustomerId }: { opened: boolean; onClose: () => void; defaultCustomerId?: number }) {
  const [selected, setSelected] = useState<string | null>(defaultCustomerId === undefined ? null : String(defaultCustomerId));
  const [editing, setEditing] = useState(false);
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => get<Customer[]>("/customers"), enabled: opened });
  const customer = customers.data?.find(({ id }) => String(id) === selected);
  const details = useQuery({ queryKey: ["customer", selected], queryFn: () => get<CustomerDetail>(`/customers/${selected}`), enabled: opened && selected !== null });
  return (
    <Modal opened={opened} onClose={onClose} title="Customers" size="lg">
      <Stack gap="md">
        {customers.error ? <Problem error={customers.error} retry={customers.refetch} /> : null}
        <Select label="Customer" placeholder="Choose a customer or create one" value={selected} onChange={(id) => { setEditing(false); setSelected(id); }} searchable clearable
          data={(customers.data ?? []).map(({ id, name }) => ({ value: String(id), label: name }))} />
        {selected === null || (editing && customer) ? (
          <CustomerEditor key={customer?.id ?? "new"} customer={customer} onSaved={({ id }) => { setSelected(String(id)); setEditing(false); }} />
        ) : (
          <>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setSelected(null)}>New customer</Button>
              <Button variant="default" disabled={!customer} onClick={() => setEditing(true)}>Edit customer</Button>
            </Group>
            {details.error ? <Problem error={details.error} retry={details.refetch} /> : null}
            {details.data ? (
              <>
                <RefundForm route={`/customers/${selected}/refunds`} creditCents={details.data.creditCents} />
                <CustomerCashHistory payments={details.data.payments} refunds={details.data.refunds} onInvoiceClick={onClose} />
              </>
            ) : <Loading />}
          </>
        )}
      </Stack>
    </Modal>
  );
}

export function RefundForm({ route, creditCents }: { route: string; creditCents: number }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState<number | string>("");
  const [method, setMethod] = useState<string | null>(null);
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const actionId = useRef<string | null>(null);
  const submitting = useRef(false);
  const cents = Math.round(Number(amount) * 100);
  const canRefund = canRecordRefund(cents, creditCents, method);
  const save = async () => {
    if (!canRefund || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      actionId.current ??= crypto.randomUUID();
      const refund = await post<CustomerRefund>(route, refundPayload(cents, method, memo, actionId.current));
      actionId.current = null;
      setAmount("");
      setMethod(null);
      setMemo("");
      toastOk(`${refund.number} recorded`);
      await queryClient.invalidateQueries();
    } catch (error) {
      toastErr(error);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  if (creditCents <= 0) return null;
  return (
    <Card title="Customer refund" subtitle={`${usd(creditCents)} available to refund`}>
      <Group align="flex-end">
        <NumberInput label="Refund amount $" value={amount} min={0} max={creditCents / 100} decimalScale={2} hideControls disabled={busy}
          onChange={(value) => { actionId.current = null; setAmount(value); }} />
        <Select label="Refund method" withAsterisk placeholder="Choose how it was paid" allowDeselect={false} disabled={busy}
          data={REFUND_METHODS} value={method} onChange={(value) => { actionId.current = null; setMethod(value); }} />
        <TextInput label="Memo" placeholder="e.g. Visa ending 4242" maxLength={300} disabled={busy} value={memo}
          onChange={(e) => { actionId.current = null; setMemo(e.currentTarget.value); }} />
        <HoldToConfirmButton onConfirm={save} disabled={!canRefund} busy={busy} confirmed="Recording…">
          Hold to record refund
        </HoldToConfirmButton>
      </Group>
    </Card>
  );
}

function RefundRow({ refund, onInvoiceClick }: { refund: CustomerRefund; onInvoiceClick?: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const voidRefund = async () => {
    setBusy(true);
    try {
      await post(`/customer-refunds/${refund.id}/void`, { version: refund.version });
      setConfirming(false);
      toastOk(`${refund.number} voided`);
      await queryClient.invalidateQueries();
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Group justify="space-between" gap="xs">
      <Stack gap={4}>
        <Text>Refund <Anchor component={Link} to={`/sales/refunds/${refund.id}`} onClick={onInvoiceClick}>{refund.number}</Anchor> · {formatDate(refund.refundedAt)} · {refundMethodLabel(refund.method)}</Text>
        {refund.allocations?.length ? (
          <Group gap="xs">{refund.allocations.map(({ invoice }) => (
            <Anchor key={invoice.id} size="sm" component={Link} to={`/sales/invoices/${invoice.id}`} onClick={onInvoiceClick}>{invoice.number}</Anchor>
          ))}</Group>
        ) : null}
      </Stack>
      <Group gap="xs">
        <Money cents={-(refund.appliedCents ?? refund.amountCents)} />
        <StatusPill status={refund.status} />
        {refund.status === "POSTED" ? confirming ? (
          <Group gap="xs">
            <Button variant="subtle" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
            <HoldToConfirmButton tone="danger" onConfirm={voidRefund} busy={busy} confirmed="Voiding…">
              Hold to void {refund.number}
            </HoldToConfirmButton>
          </Group>
        ) : <Button variant="default" onClick={() => setConfirming(true)} aria-label={`Void ${refund.number}`}>Void…</Button> : null}
      </Group>
    </Group>
  );
}

export function CustomerCashHistory({ payments, refunds = [], onInvoiceClick }: {
  payments: CustomerPayment[]; refunds?: CustomerRefund[]; onInvoiceClick?: () => void;
}) {
  if (!payments.length && !refunds.length) return null;
  return (
    <Card title={refunds.length ? "Payments and refunds" : "Payments"}>
      <Stack gap="sm">
        {payments.map((payment) => (
          <Group key={payment.id} justify="space-between">
            <Group gap="xs">
              <Text>{payment.number} · {formatDate(payment.paidAt)} · {payment.method}</Text>
              {payment.invoice ? <Anchor size="sm" component={Link} to={`/sales/invoices/${payment.invoice.id}`} onClick={onInvoiceClick}>{payment.invoice.number}</Anchor> : null}
            </Group>
            <Money cents={payment.amountCents} />
          </Group>
        ))}
        {refunds.map((refund) => <RefundRow key={refund.id} refund={refund} onInvoiceClick={onInvoiceClick} />)}
      </Stack>
    </Card>
  );
}

function InvoiceAddress({ label, name, address }: { label: string; name?: string; address?: Address | null }) {
  const locality = [[address?.city, address?.region].filter(Boolean).join(", "), address?.postalCode].filter(Boolean).join(" ");
  const lines = [address?.line1, address?.line2, locality, address?.country].filter(Boolean);
  return (
    <Stack gap={2} aria-label={label}>
      <Text fw={600}>{label}</Text>
      {name ? <Text size="sm">{name}</Text> : null}
      {lines.length ? lines.map((line, index) => <Text size="sm" key={index}>{line}</Text>) : <Text size="sm" c="dimmed">No address on file</Text>}
    </Stack>
  );
}

/** Subtotal, Shipping & handling, Sales tax (rate and amount), Total: always in this order, Total last. */
export function SalesTotals({ subtotalCents, shippingCents, taxRatePct, taxCents, totalCents }: { subtotalCents: number; shippingCents: number; taxRatePct: number; taxCents: number; totalCents: number }) {
  return (
    <Stack gap={4} maw={360} ml="auto" aria-label="Order totals">
      <Group justify="space-between"><Text>Subtotal</Text><Money cents={subtotalCents} /></Group>
      <Group justify="space-between"><Text>Shipping &amp; handling</Text><Money cents={shippingCents} /></Group>
      <Group justify="space-between"><Text>Sales tax ({taxRatePct}%)</Text><Money cents={taxCents} /></Group>
      <Group justify="space-between"><Text fw={700}>Total</Text><Text fw={700}><Money cents={totalCents} /></Text></Group>
    </Stack>
  );
}

const filterKeys = ["search", "customerId", "invoicingStatus", "paymentStatus", "shippingStatus", "lifecycle", "from", "to"] as const;
type FilterKey = (typeof filterKeys)[number];
const filterOptions = {
  invoicingStatus: [{ value: "NOT_INVOICED", label: "Not invoiced" }, { value: "PARTIAL", label: "Part invoiced" }, { value: "INVOICED", label: "Invoiced" }],
  paymentStatus: [{ value: "UNPAID", label: "Unpaid" }, { value: "PARTIAL", label: "Part paid" }, { value: "PAID", label: "Paid" }, { value: "REFUND_DUE", label: "Credit due" }],
  shippingStatus: [{ value: "NOT_SHIPPED", label: "Not shipped" }, { value: "PARTIAL", label: "Part shipped" }, { value: "SHIPPED", label: "Shipped" }],
  lifecycle: [{ value: "OPEN", label: "Open" }, { value: "ALL", label: "All" }, { value: "CLOSED", label: "Closed / cancelled" }],
};

function readFilters(params: URLSearchParams): Record<FilterKey, string> {
  const choice = (key: keyof typeof filterOptions, fallback = "") =>
    filterOptions[key].some((option) => option.value === params.get(key)) ? params.get(key)! : fallback;
  return {
    search: params.get("search") ?? "",
    customerId: params.get("customerId") ?? "",
    invoicingStatus: choice("invoicingStatus"),
    paymentStatus: choice("paymentStatus"),
    shippingStatus: choice("shippingStatus"),
    lifecycle: choice("lifecycle", "OPEN"),
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
  };
}

function filterOrders(orders: SalesOrder[], filters: Record<FilterKey, string>) {
  const search = filters.search.trim().toLowerCase();
  const from = filters.from ? new Date(`${filters.from}T00:00:00`).getTime() : NaN;
  const until = filters.to ? new Date(`${filters.to}T00:00:00`) : null;
  until?.setDate(until.getDate() + 1);
  const end = until?.getTime() ?? NaN;
  return orders.filter((order) => {
    if (filters.lifecycle === "OPEN" && order.lifecycle !== "OPEN") return false;
    if (filters.lifecycle === "CLOSED" && order.lifecycle !== "CLOSED" && order.lifecycle !== "CANCELED") return false;
    if (filters.customerId && String(order.customerId) !== filters.customerId) return false;
    if (filters.invoicingStatus && order.invoicingStatus !== filters.invoicingStatus) return false;
    if (filters.paymentStatus && order.paymentStatus !== filters.paymentStatus) return false;
    if (filters.shippingStatus && order.shippingStatus !== filters.shippingStatus) return false;
    const created = new Date(order.createdAt).getTime();
    if (!Number.isNaN(from) && created < from) return false;
    if (!Number.isNaN(end) && created >= end) return false;
    return !search || [order.number, order.customer?.name, ...order.lines.flatMap((line) => [line.item?.sku, line.item?.name])]
      .some((value) => value?.toLowerCase().includes(search));
  });
}

function Axes({ order }: { order: SalesOrder }) {
  return (
    <Group gap={6}>
      <StatusPill status={order.invoicingStatus} label={order.invoicingStatus === "PARTIAL" ? "Part invoiced" : undefined} />
      <StatusPill status={order.paymentStatus} label={order.paymentStatus === "REFUND_DUE" ? "Credit due" : undefined} />
      <StatusPill status={order.shippingStatus} label={order.shippingStatus === "PARTIAL" ? "Part shipped" : undefined} />
    </Group>
  );
}

export function SalesOrders() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [showCustomers, setShowCustomers] = useState(false);
  const queryClient = useQueryClient();
  const filters = readFilters(searchParams);
  const updateFilter = (key: FilterKey, value: string | null) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value && !(key === "lifecycle" && value === "OPEN")) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  };
  const clearFilters = () => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    filterKeys.forEach((key) => next.delete(key));
    return next;
  });
  const activeCount = (["customerId", "invoicingStatus", "paymentStatus", "shippingStatus", "from", "to"] as const).filter((key) => filters[key]).length;
  const orders = useQuery({ queryKey: ["sales-orders", "ALL"], queryFn: () => get<SalesOrder[]>("/sales-orders?lifecycle=ALL") });
  if (orders.error) return <><PageHeader title="Sales" /><Problem error={orders.error} retry={() => void orders.refetch()} /></>;
  if (!orders.data) return <><PageHeader title="Sales" /><Loading /></>;
  const filtered = filterOrders(orders.data, filters);
  const tabs = orderLifecycleTabs(filterOrders(orders.data, { ...filters, lifecycle: "ALL" }));
  const customers = [...new Map(orders.data.flatMap((order) => order.customer ? [[String(order.customer.id), order.customer.name] as const] : [])).entries()]
    .map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  return (
    <div className="pi-pilot">
    <PullToRefresh onRefresh={orders.refetch}>
      <PageHeader
        title="Sales"
        subtitle="Orders from customers, invoicing and shipping."
        action={<Group gap="xs">
          <Button variant="default" onClick={() => setShowCustomers(true)}>Customers</Button>
          <Button component={Link} to="/sales/orders/new" leftSection={<IconPlus size={18} />}>New</Button>
        </Group>}
      />
      <CustomerBook opened={showCustomers} onClose={() => setShowCustomers(false)} />
      <Stack gap="md">
      <section className="pi-bills-list">
      <h2 className="visually-hidden">Sales orders</h2>
      <h2 className="visually-hidden">Find orders</h2>
      <PageTabs tabs={tabs} value={filters.lifecycle} onChange={(value) => updateFilter("lifecycle", value)} label="Order views">
        {(viewSwitch) => (
          <DataTable
            tabPanel={filters.lifecycle}
            listToolbar={{
              label: "Filter sales orders",
              viewSwitch,
              search: { label: "Search orders", placeholder: "SO number, customer, item SKU or name", value: filters.search, onChange: (value) => updateFilter("search", value) },
              count: { shown: filtered.length, total: orders.data.length, noun: "order" },
              filterCount: activeCount,
              clear: activeCount > 0 || filters.search ? clearFilters : undefined,
              savedViews: {
                storageKey: "sales-orders",
                current: Object.fromEntries(filterKeys.flatMap((key) => (searchParams.get(key) ? [[key, searchParams.get(key)!] as const] : []))),
                apply: (values) => setSearchParams((current) => {
                  const next = new URLSearchParams(current);
                  filterKeys.forEach((key) => next.delete(key));
                  for (const [key, value] of Object.entries(values)) next.set(key, value);
                  return next;
                }, { replace: true }),
              },
              filters: (
                <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 6 }}>
                  <Select label="Customer" placeholder="All customers" data={customers} value={filters.customerId || null} onChange={(value) => updateFilter("customerId", value)} searchable clearable nothingFoundMessage="No customers found" />
                  <Select label="Invoicing" placeholder="All invoicing statuses" data={filterOptions.invoicingStatus} value={filters.invoicingStatus || null} onChange={(value) => updateFilter("invoicingStatus", value)} clearable />
                  <Select label="Payment" placeholder="All payment statuses" data={filterOptions.paymentStatus} value={filters.paymentStatus || null} onChange={(value) => updateFilter("paymentStatus", value)} clearable />
                  <Select label="Shipping" placeholder="All shipping statuses" data={filterOptions.shippingStatus} value={filters.shippingStatus || null} onChange={(value) => updateFilter("shippingStatus", value)} clearable />
                  <TextInput type="date" label="Created from" value={filters.from} onChange={(event) => updateFilter("from", event.currentTarget.value)} />
                  <TextInput type="date" label="Created to" value={filters.to} onChange={(event) => updateFilter("to", event.currentTarget.value)} />
                </SimpleGrid>
              ),
            }}
            variant="card"
            id="sales-orders"
            prefetch={(order) => void queryClient.prefetchQuery({ queryKey: ["sales-order", String(order.id)], queryFn: () => get(`/sales-orders/${order.id}`), staleTime: 30_000 })}
            label="Sales orders"
            rows={filtered}
            rowKey={(order) => order.id}
            to={(order) => `/sales/orders/${order.id}`}
            selectable={{ filename: "sales-orders-selected.csv", csv: (order) => ({ Order: order.number, Customer: order.customer?.name, Created: formatDate(order.createdAt), By: order.createdBy, Invoicing: order.invoicingStatus, Payment: order.paymentStatus, Shipping: order.shippingStatus, Total: (order.totalCents / 100).toFixed(2) }) }}
            empty={orders.data.length ? "No orders match these filters." : <><div>No sales orders yet.</div><Button component={Link} to="/sales/orders/new" size="compact-md" mt="sm">New sales order</Button></>}
            columns={[
              { key: "number", label: "Order", width: 130, primary: true, strong: true, render: (order) => order.number },
              { key: "customer", label: "Customer", render: (order) => order.customer?.name ?? "Customer not set" },
              { key: "date", label: "Created", width: 120, render: (order) => formatDate(order.createdAt) },
              { key: "by", label: "By", width: 110, render: (order) => order.createdBy },
              { key: "invoicing", label: "Invoicing", width: 140, render: (order) => <StatusPill status={order.invoicingStatus} label={order.invoicingStatus === "PARTIAL" ? "Part invoiced" : undefined} /> },
              { key: "payment", label: "Payment", width: 110, render: (order) => <StatusPill status={order.paymentStatus} /> },
              { key: "shipping", label: "Shipping", width: 140, render: (order) => <StatusPill status={order.shippingStatus} label={order.shippingStatus === "PARTIAL" ? "Part shipped" : undefined} /> },
              { key: "total", label: "Total", width: 120, align: "right", strong: true, render: (order) => <Money cents={order.totalCents} /> },
            ]}
            totals={[{ key: "total", label: "Total", kind: "sum", format: "money", value: (order) => order.totalCents }]}
            phoneGroup={(order) => ({ key: order.customerId ?? "unassigned", label: order.customer?.name ?? "Customer not set" })}
            phone={(order, grouped) => ({
              title: grouped ? order.number : `${order.number} · ${order.customer?.name ?? "Customer not set"}`,
              meta: <Stack gap={6} mt={4}><span>By {order.createdBy} · {formatDate(order.createdAt)}{order.lifecycle !== "OPEN" ? ` · ${order.lifecycle.toLowerCase()}` : ""}</span><Axes order={order} /></Stack>,
              aside: <Text fw={600}><Money cents={order.totalCents} /></Text>,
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

type DraftLine = { key: string; id?: number; itemId: string | null; qty: number; price: number; qtyShipped: number; qtyInvoiced: number };

/** One paste row per barcode so a UPC matches as well as a SKU. */
function pasteItems(list: Item[]) {
  return list.flatMap((item) => {
    const codes = [...new Set((item.barcodes ?? []).map((barcode) => barcode.code.trim()).filter((code) => code !== ""))];
    if (codes.length === 0) return [{ id: item.id, sku: item.sku, name: item.name }];
    return codes.map((barcode) => ({ id: item.id, sku: item.sku, name: item.name, barcode }));
  });
}

function priceDollars(cents: number | null, item: Item | undefined): number {
  return (cents ?? item?.priceCents ?? 0) / 100;
}

/** One bundle on a sales order: a single line with its own price, and the components it brings. */
export function BundleLine({ pick, bundles, index, onChange, onRemove }: {
  pick: BundlePick;
  bundles: Item[];
  index: number;
  onChange: (next: BundlePick) => void;
  onRemove: () => void;
}) {
  const bundle = bundles.find((b) => String(b.id) === pick.bundleId);
  return (
    <Stack gap={4} data-testid="bundle-line">
      <div className="form-line" data-labelled="true">
        <Select
          label="Bundle" placeholder="Choose a bundle" searchable clearable
          data={bundles.map((b) => ({ value: String(b.id), label: `${b.sku} · ${b.name}` }))} value={pick.bundleId}
          onChange={(value) => onChange(changeBundle(pick, bundles, value))}
          nothingFoundMessage="No bundle matches."
        />
        <NumberInput label="Qty" role="spinbutton" value={pick.qty} min={1} allowDecimal={false} hideControls inputMode="numeric" onChange={(v) => onChange({ ...pick, qty: Number(v) || 1 })} />
        <NumberInput label="Bundle price $" role="spinbutton" value={pick.price} min={0} decimalScale={2} hideControls inputMode="decimal" onChange={(v) => onChange({ ...pick, price: Number(v) || 0 })} />
        <ActionIcon className="form-line-remove" variant="subtle" color="ink" size={44} onClick={onRemove} aria-label={`Remove bundle ${index + 1}`}>
          <IconTrash size={18} aria-hidden="true" />
        </ActionIcon>
      </div>
      {bundle ? (
        <Text size="sm" c="dimmed" component="ul" m={0} pl="md" aria-label="Included items">
          {(bundle.components ?? []).map((c) => (
            <li key={c.id}>{c.qty * pick.qty} × {c.sku} · {c.name}</li>
          ))}
        </Text>
      ) : null}
    </Stack>
  );
}

export function NewSalesOrder() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const customers = useQuery({ queryKey: ["customers"], queryFn: () => get<Customer[]>("/customers") });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [addresses, setAddresses] = useState(emptyAddresses);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([{ itemId: null as string | null, qty: 1, price: 0 }]);
  const [bundlePicks, setBundlePicks] = useState<BundlePick[]>([]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [shipping, setShipping] = useState(0);
  const [taxRate, setTaxRate] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const form = useBlurErrors();
  const stacked = useMediaQuery("(max-width: 899px)") ?? false;
  const sellable = (items.data ?? []).filter((item) => !item.isBundle && item.trackingMode !== "SERIAL");
  const bundles = pickableBundles(items.data ?? []);
  const applyPasted = (matched: PastedLine[]) => {
    const byId = new Map(sellable.map((item) => [item.id, item]));
    const incoming = matched.map((line) => ({
      itemId: String(line.item.id),
      qty: line.qty,
      price: priceDollars(line.amountCents, byId.get(line.item.id)),
    }));
    setLines((current) => {
      const first = current[0];
      const dropBlank = first != null && first.itemId == null && first.qty === 1 && first.price === 0;
      return [...(dropBlank ? current.slice(1) : current), ...incoming];
    });
  };
  const activePicks = bundlePicks.filter((p) => p.bundleId);
  const plainLines = lines.filter((l) => l.itemId || bundlePicks.length === 0);
  const subtotal = plainLines.reduce((s, l) => s + l.qty * Math.round(l.price * 100), 0)
    + activePicks.reduce((s, p) => s + p.qty * Math.round(p.price * 100), 0);
  const shippingCents = Math.round(shipping * 100);
  const taxCents = Math.round(((subtotal + shippingCents) * Math.round(taxRate * 100)) / 10000);
  const named = Boolean(customerId) || customerName.trim().length > 0;
  const valid = named && plainLines.every((l) => l.itemId) && bundlePicks.every((p) => p.bundleId) && plainLines.length + bundlePicks.length > 0;
  /** Plain lines plus bundle components; an item can appear once per order, so repeats are added up. */
  const orderLines = () => {
    const merged = new Map<number, { qtyOrdered: number; cents: number }>();
    const add = (itemId: number, qty: number, unitCents: number) => {
      const prev = merged.get(itemId) ?? { qtyOrdered: 0, cents: 0 };
      merged.set(itemId, { qtyOrdered: prev.qtyOrdered + qty, cents: prev.cents + qty * unitCents });
    };
    for (const l of plainLines) add(Number(l.itemId), l.qty, Math.round(l.price * 100));
    for (const l of expandBundles(activePicks, items.data ?? [])) add(l.itemId, l.qtyOrdered, l.unitPriceCents);
    return [...merged.entries()].map(([itemId, v]) => ({ itemId, qtyOrdered: v.qtyOrdered, unitPriceCents: Math.round(v.cents / v.qtyOrdered) }));
  };
  const loadError = customers.error ?? warehouses.error ?? items.error;
  const label = (i: number, text: string) => (stacked || i === 0 ? { label: text } : { "aria-label": `${text}, line ${i + 1}` });
  const save = async () => {
    if (busy || !form.submit(valid)) return;
    setBusy(true);
    setFailed("");
    try {
      let id = customerId ? Number(customerId) : 0;
      if (!id) {
        const created = await post<Customer>("/customers", { ...addresses, name: customerName.trim() });
        id = created.id;
        await queryClient.invalidateQueries({ queryKey: ["customers"] });
        setCustomerId(String(id));
        setCustomerName("");
        setAddresses(emptyAddresses);
      }
      const order = await post<SalesOrder>("/sales-orders", {
        customerId: id,
        warehouseId: Number(warehouseId ?? warehouses.data?.[0]?.id),
        notes: notes || undefined,
        shippingCents,
        taxRatePct: taxRate,
        lines: orderLines(),
      });
      toastOk(`${order.number} created`);
      await queryClient.invalidateQueries();
      navigate(`/sales/orders/${order.id}`);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="pi-pilot">
      <Stack gap="md" maw={880}>
        <PageHeader back={{ to: "/sales/orders", label: "Sales" }} title="New sales order" />
        {loadError ? <Problem error={loadError} retry={() => { void customers.refetch(); void warehouses.refetch(); void items.refetch(); }} /> : null}
        <Card title="Customer and shipping">
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Select
              label="Customer" placeholder={customers.isLoading ? "Loading customers…" : "Choose a customer"} disabled={customers.isLoading}
              data={(customers.data ?? []).map((c) => ({ value: String(c.id), label: c.name }))} value={customerId} onChange={(value) => { setCustomerId(value); if (value) setCustomerName(""); }} searchable clearable
              nothingFoundMessage="No customer by that name. Type a new name below."
              onBlur={form.blur("customer")} error={form.show("customer", named ? null : "Choose a customer, or type a new name.")}
            />
            <TextInput label="Or a new customer" placeholder="Name" value={customerName} disabled={Boolean(customerId)} onChange={(e) => setCustomerName(e.currentTarget.value)} onBlur={form.blur("customer")} />
            <Select label="Ship from" disabled={warehouses.isLoading} data={(warehouses.data ?? []).map((w) => ({ value: String(w.id), label: w.name }))} value={warehouseId ?? (warehouses.data?.[0] ? String(warehouses.data[0].id) : null)} onChange={setWarehouseId} allowDeselect={false} />
          </SimpleGrid>
          {!customerId && customerName.trim() ? (
            <Stack mt="md"><CustomerAddressFields value={addresses} onChange={setAddresses} /></Stack>
          ) : null}
        </Card>
        <Card title="Line items">
          <Stack gap="sm" role="group" aria-label="Order lines">
            {lines.map((line, i) => (
              <div key={i} className="form-line" data-labelled={stacked || i === 0 ? "true" : undefined}>
                <Select
                  {...label(i, "Item")} withAsterisk={stacked || i === 0} placeholder={items.isLoading ? "Loading items…" : "Search by SKU or name"} disabled={items.isLoading}
                  data={sellable.map((it) => ({ value: String(it.id), label: `${it.sku} · ${it.name}` }))} value={line.itemId}
                  onChange={(value) => {
                    const item = sellable.find((it) => String(it.id) === value);
                    setLines(lines.map((l, j) => (j === i ? { ...l, itemId: value, price: item?.priceCents != null ? item.priceCents / 100 : l.price } : l)));
                  }}
                  searchable nothingFoundMessage="No item matches. Add it in Stock first."
                  onBlur={form.blur(`item-${i}`)} error={form.show(`item-${i}`, line.itemId ? null : lines.length > 1 ? "Choose an item, or remove this line." : "Choose the item to sell.")}
                />
                <NumberInput {...label(i, "Qty")} role="spinbutton" value={line.qty} min={1} allowDecimal={false} hideControls inputMode="numeric" onChange={(v) => setLines(lines.map((l, j) => (j === i ? { ...l, qty: Number(v) || 1 } : l)))} />
                <NumberInput {...label(i, "Price $")} role="spinbutton" value={line.price} min={0} decimalScale={2} hideControls inputMode="decimal" onChange={(v) => setLines(lines.map((l, j) => (j === i ? { ...l, price: Number(v) || 0 } : l)))} />
                <ActionIcon className="form-line-remove" variant="subtle" color="ink" size={44} onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1} aria-label={lines.length === 1 ? "Remove line (an order needs at least one)" : `Remove line ${i + 1}`}>
                  <IconTrash size={18} aria-hidden="true" />
                </ActionIcon>
              </div>
            ))}
            {bundlePicks.map((pick, i) => (
              <BundleLine
                key={pick.key} pick={pick} bundles={bundles} index={i}
                onChange={(next) => setBundlePicks(bundlePicks.map((p, j) => (j === i ? next : p)))}
                onRemove={() => setBundlePicks(bundlePicks.filter((_, j) => j !== i))}
              />
            ))}
            <Group>
              <Button variant="light" onClick={() => setLines([...lines, { itemId: null, qty: 1, price: 0 }])}>Add line</Button>
              <Button variant="default" disabled={items.isLoading} onClick={() => setPasteOpen(true)}>Paste lines</Button>
            </Group>
            {bundles.length > 0 ? (
              <Select
                label="Bundle" placeholder="Add a bundle to this order" searchable value={null}
                data={bundles.map((b) => ({ value: String(b.id), label: `${b.sku} · ${b.name}` }))}
                onChange={(value) => {
                  const bundle = bundles.find((b) => String(b.id) === value);
                  if (bundle) setBundlePicks([...bundlePicks, newBundlePick(bundle, `b${bundlePicks.length}-${bundle.id}-${Date.now()}`)]);
                }}
              />
            ) : null}
          </Stack>
        </Card>
        <PasteLinesModal
          opened={pasteOpen}
          onClose={() => setPasteOpen(false)}
          title="Paste lines"
          kind="price"
          items={pasteItems(sellable)}
          applyLabel="Add lines"
          onApply={applyPasted}
        />
        <Card title="Shipping and notes">
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <NumberInput label="Shipping & handling $" value={shipping} min={0} decimalScale={2} hideControls inputMode="decimal" onChange={(v) => setShipping(Number(v) || 0)} />
              <NumberInput label="Sales tax rate %" value={taxRate} min={0} max={100} decimalScale={2} hideControls inputMode="decimal" onChange={(v) => setTaxRate(Number(v) || 0)} />
            </SimpleGrid>
            <Textarea label="Notes" description="Optional. Shown on the order." value={notes} onChange={(e) => setNotes(e.currentTarget.value)} autosize minRows={2} />
          </Stack>
        </Card>
        {failed ? <AlertBanner tone="error" action={null}>The order was not created. {failed} Nothing was saved.</AlertBanner> : null}
        <Card title="Order total">
          <div aria-live="polite">
            <SalesTotals subtotalCents={subtotal} shippingCents={shippingCents} taxRatePct={taxRate} taxCents={taxCents} totalCents={subtotal + shippingCents + taxCents} />
          </div>
          <Group justify="flex-end" mt="md">
            <Button size="md" type="submit" loading={busy}>Create order</Button>
          </Group>
        </Card>
      </Stack>
      </div>
    </form>
  );
}

/**
 * Bill-and-hold invoicing takes units out of the cost pool. Say so before the
 * hold, in one sentence per short line. Ship-first orders cost at shipment.
 */
function invoiceHoldReason(order: SalesOrder): string | null {
  if (order.billAndHold === false) return null;
  if (order.billAndHold == null && order.lines.some((line) => line.qtyShipped > 0 || line.qtyInvoiced > 0)) return null;
  const remaining = new Map<number, number>();
  const short: string[] = [];
  for (const line of order.lines) {
    const needed = line.qtyOrdered - (line.qtyReturnedFromCustody ?? 0) - line.qtyInvoiced;
    if (needed <= 0 || typeof line.qtyAvailableCosted !== "number") continue;
    const have = remaining.get(line.itemId) ?? line.qtyAvailableCosted;
    if (have < needed) short.push(`${line.item?.sku ?? "Item"}: ${Math.max(have, 0)} on hand and costed, ${needed} needed.`);
    remaining.set(line.itemId, have - needed);
  }
  return short.length ? `${short.join(" ")} Receive stock before invoicing.` : null;
}

export function SalesOrderDetail() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const order = useQuery({ queryKey: ["sales-order", id], queryFn: () => get<SalesOrder>(`/sales-orders/${id}`) });
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const [notes, setNotes] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [trackingCompany, setTrackingCompany] = useState("");
  const [shipping, setShipping] = useState(0);
  const [taxRate, setTaxRate] = useState(0);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seed, setSeed] = useState("");
  useEffect(() => {
    if (!order.data) return;
    const next = `${order.data.id}:${order.data.version}`;
    if (next === seed) return;
    setSeed(next);
    setNotes(order.data.notes ?? "");
    setShipping(order.data.shippingCents / 100);
    setTaxRate(order.data.taxRatePct);
    setLines(order.data.lines.map((line) => ({
      key: String(line.id),
      id: line.id,
      itemId: String(line.itemId),
      qty: line.qtyOrdered,
      price: line.unitPriceCents / 100,
      qtyShipped: line.qtyShipped,
      qtyInvoiced: line.qtyInvoiced + (line.qtyReturnedFromCustody ?? 0),
    })));
  }, [order.data, seed]);
  if (order.error) return <Problem error={order.error} retry={() => void order.refetch()} />;
  if (!order.data) return <Loading />;
  const current = order.data;
  const remainingToShip = current.lines.some((line) => line.qtyOrdered > line.qtyShipped + (line.qtyReturnedFromCustody ?? 0));
  const open = current.lifecycle === "OPEN";
  const invoiceReason = invoiceHoldReason(current);
  const sellable = (items.data ?? []).filter((item) => !item.isBundle && item.trackingMode !== "SERIAL");
  const applyPasted = (matched: PastedLine[]) => {
    const byId = new Map(sellable.map((item) => [item.id, item]));
    const stamp = Date.now();
    const incoming: DraftLine[] = matched.map((line, index) => ({
      key: `paste-${stamp}-${index}`,
      itemId: String(line.item.id),
      qty: line.qty,
      price: priceDollars(line.amountCents, byId.get(line.item.id)),
      qtyShipped: 0,
      qtyInvoiced: 0,
    }));
    setLines((existing) => {
      const first = existing[0];
      const dropBlank = first != null && first.id == null && first.itemId == null && first.qty === 1 && first.price === 0 && first.qtyShipped === 0 && first.qtyInvoiced === 0;
      return [...(dropBlank ? existing.slice(1) : existing), ...incoming];
    });
  };
  const act = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      toastOk(done);
      await queryClient.invalidateQueries();
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  const save = () => act(async () => {
    await put(`/sales-orders/${current.id}`, {
      version: current.version,
      notes,
      shippingCents: Math.round(shipping * 100),
      taxRatePct: taxRate,
      lines: lines.map((line) => ({
        ...(line.id ? { id: line.id } : {}),
        itemId: Number(line.itemId),
        qtyOrdered: line.qty,
        unitPriceCents: Math.round(line.price * 100),
      })),
    });
  }, `${current.number} saved`);
  return (
    <div className="pi-pilot">
    <Stack gap="md">
      <PageHeader back={{ to: "/sales/orders", label: "Sales" }} title={current.number} subtitle={`${current.customer?.name ?? "Customer not set"} · from ${current.warehouse?.name ?? "warehouse"} · by ${current.createdBy}`} action={<Axes order={current} />} />
      <div className="pi-kpis">
        <KpiCard label="Order total" value={usd(current.totalCents)} figure={current.totalCents} />
      </div>
      <Card title="Lines">
        <Table.ScrollContainer minWidth={640}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Item</Table.Th>
                <Table.Th ta="right">Ordered</Table.Th>
                <Table.Th ta="right">Shipped</Table.Th>
                <Table.Th ta="right">Invoiced</Table.Th>
                <Table.Th ta="right">Price</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {lines.map((line, i) => (
                <Table.Tr key={line.key}>
                  <Table.Td>
                    {line.id ? (current.lines.find((l) => l.id === line.id)?.item?.name ?? "Item") : (
                      <Select aria-label={`Item, line ${i + 1}`} data={sellable.map((it) => ({ value: String(it.id), label: `${it.sku} · ${it.name}` }))} value={line.itemId} onChange={(value) => setLines(lines.map((l, j) => j === i ? { ...l, itemId: value } : l))} searchable placeholder="Item" />
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    {open ? <NumberInput role="spinbutton" aria-label={`Quantity, line ${i + 1}`} value={line.qty} min={Math.max(1, line.qtyShipped, line.qtyInvoiced)} allowDecimal={false} hideControls w={88} ml="auto" onChange={(v) => setLines(lines.map((l, j) => j === i ? { ...l, qty: Number(v) || 1 } : l))} /> : line.qty}
                  </Table.Td>
                  <Table.Td ta="right">{line.qtyShipped}</Table.Td>
                  <Table.Td ta="right">{line.qtyInvoiced}</Table.Td>
                  <Table.Td ta="right">
                    {open && line.qtyInvoiced === 0 ? <NumberInput role="spinbutton" aria-label={`Price, line ${i + 1}`} value={line.price} min={0} decimalScale={2} hideControls w={110} ml="auto" onChange={(v) => setLines(lines.map((l, j) => j === i ? { ...l, price: Number(v) || 0 } : l))} /> : usd(Math.round(line.price * 100))}
                  </Table.Td>
                  <Table.Td>
                    {open && line.qtyShipped === 0 && line.qtyInvoiced === 0 && lines.length > 1 ? (
                      <ActionIcon variant="subtle" color="ink" size={44} aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}><IconTrash size={16} /></ActionIcon>
                    ) : null}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {open ? (
          <Group mt="sm" justify="space-between">
            <Group>
              <Button variant="light" onClick={() => setLines([...lines, { key: `new-${lines.length}-${Date.now()}`, itemId: null, qty: 1, price: 0, qtyShipped: 0, qtyInvoiced: 0 }])}>Add line</Button>
              <Button variant="default" disabled={items.isLoading || busy} onClick={() => setPasteOpen(true)}>Paste lines</Button>
            </Group>
            <Button onClick={() => void save()} loading={busy} disabled={lines.some((line) => !line.itemId)}>Save lines</Button>
          </Group>
        ) : null}
        {open ? (
          <PasteLinesModal
            opened={pasteOpen}
            onClose={() => setPasteOpen(false)}
            title="Paste lines"
            kind="price"
            items={pasteItems(sellable)}
            applyLabel="Add lines"
            onApply={applyPasted}
          />
        ) : null}
        {open ? (
          <SimpleGrid cols={{ base: 1, sm: 2 }} mt="sm">
            <NumberInput label="Shipping & handling $" value={shipping} min={0} decimalScale={2} hideControls onChange={(v) => setShipping(Number(v) || 0)} />
            <NumberInput label="Sales tax rate %" value={taxRate} min={0} max={100} decimalScale={2} hideControls onChange={(v) => setTaxRate(Number(v) || 0)} />
          </SimpleGrid>
        ) : null}
        <Group mt="md" justify="flex-end"><SalesTotals {...current} /></Group>
      </Card>
      <Card title="Notes">
        <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.currentTarget.value)} disabled={!open} autosize minRows={2} />
      </Card>
      <h2 className="pi-subheading">Related documents</h2>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Card title="Invoices">
          <Stack gap="sm">
          {(current.invoices ?? []).length === 0 ? <Text c="dimmed">Nothing invoiced yet.</Text> : null}
          {(current.invoices ?? []).map((invoice) => (
            <Group key={invoice.id} justify="space-between">
              <Anchor component={Link} to={`/sales/invoices/${invoice.id}`}>{invoice.number}</Anchor>
              <Group gap="xs"><Money cents={invoice.totalCents} /><StatusPill status={invoice.status} /></Group>
            </Group>
          ))}
          {open && current.invoicingStatus !== "INVOICED" ? (
            <>
              {invoiceReason ? <Text id="invoice-stock-reason">{invoiceReason}</Text> : null}
              <HoldToConfirmButton onConfirm={() => act(() => post(`/sales-orders/${current.id}/invoice`), "Invoice posted")} busy={busy} disabled={invoiceReason != null} confirmed="Posting…">
                Hold to create invoice
              </HoldToConfirmButton>
            </>
          ) : null}
          </Stack>
        </Card>
        <Card title="Shipment">
          <Stack gap="sm">
          <Text c="dimmed" size="sm">Ship releases invoiced units from customer custody.</Text>
          {open && remainingToShip ? (
            <>
              <Group grow align="flex-start">
                <TextInput label="Tracking number" description="Optional. Sent to Shopify for Shopify orders." value={trackingNumber} maxLength={200} onChange={(e) => setTrackingNumber(e.currentTarget.value)} />
                <TextInput label="Carrier" placeholder="UPS, FedEx, USPS…" value={trackingCompany} maxLength={200} onChange={(e) => setTrackingCompany(e.currentTarget.value)} />
              </Group>
              <HoldToConfirmButton onConfirm={() => act(() => post(`/sales-orders/${current.id}/ship`, trackingNumber.trim()
                ? { tracking: { number: trackingNumber.trim(), ...(trackingCompany.trim() ? { company: trackingCompany.trim() } : {}) } } : {}), `${current.number} shipped`)} busy={busy} confirmed="Shipping…">
                Hold to ship remaining
              </HoldToConfirmButton>
            </>
          ) : <Text>{open ? "Nothing left to ship." : "This order is cancelled."}</Text>}
          {open && current.shippingStatus === "NOT_SHIPPED" && current.invoicingStatus === "NOT_INVOICED" ? (
            <Button variant="default" color="red" loading={busy} onClick={() => void act(() => post(`/sales-orders/${current.id}/cancel`), `${current.number} cancelled`)}>Cancel order</Button>
          ) : null}
          </Stack>
        </Card>
      </SimpleGrid>
    </Stack>
    </div>
  );
}

export function Invoices() {
  const invoices = useQuery({ queryKey: ["customer-invoices"], queryFn: () => get<Invoice[]>("/customer-invoices") });
  const aging = useQuery({ queryKey: ["ar-aging"], queryFn: () => get<ReceivablesAging>("/reports/ar-aging") });
  const groups = aging.data?.customers.map(({ customer, totalCents, invoices }) => ({ party: customer, totalCents, entries: invoices }));
  const unpaid = groups?.reduce((sum, group) => sum + group.entries.length, 0);
  const tabs = [
    { value: "unpaid", label: "Unpaid", count: unpaid },
    { value: "all", label: "All", count: invoices.data?.length },
  ];
  const selection = usePageTab(tabs, "all", unpaid === undefined ? undefined : unpaid ? "unpaid" : "all");
  const allRows = selection.value === "all" && !invoices.error ? invoices.data : undefined;
  const overdueCount = groups?.flatMap((group) => group.entries).filter((entry) => entry.bucket !== "current" && entry.openCents > 0).length ?? 0;
  const customerCount = groups?.length;
  const subtitle = customerCount != null && invoices.data
    ? `${plural(customerCount, "customer")} · ${plural(invoices.data.length, "invoice")}. Track what customers owe.`
    : "Track what customers owe.";
  return (
    <div className="pi-pilot">
    <PullToRefresh onRefresh={() => Promise.all([invoices.refetch(), aging.refetch()])}>
      <PageHeader title="Invoices" subtitle={subtitle} />
      <Stack gap="md">
        <AgingSummary kind="invoice" groups={groups} />
        {overdueCount > 0 ? (
          <AlertBanner action={<Link className="pi-card-link" to="/sales/invoices?tab=unpaid">View unpaid</Link>}>
            {overdueCount === 1 ? "1 invoice is past due" : `${overdueCount} invoices are past due`}
          </AlertBanner>
        ) : null}
        <section className="pi-bills-list">
          <PageTabs tabs={tabs} {...selection} label="Invoice views">
            {(viewSwitch) => (
              <>
                {allRows ? <AllInvoices rows={allRows} viewSwitch={viewSwitch} /> : viewSwitch}
                <PageTabPanel value="unpaid" className="tab-fade">
                  {aging.error ? <Problem error={aging.error} retry={aging.refetch} /> : groups ? <AgingList kind="invoice" groups={groups} phoneActions={(entry) => entry.openCents > 0 ? invoicePaymentAction(entry.id, "unpaid") : null} /> : <Loading />}
                </PageTabPanel>
                {!allRows ? <PageTabPanel value="all" className="tab-fade">
                  {invoices.error ? <Problem error={invoices.error} retry={invoices.refetch} /> : <Loading />}
                </PageTabPanel> : null}
              </>
            )}
          </PageTabs>
        </section>
      </Stack>
    </PullToRefresh>
    </div>
  );
}

function invoicePaymentAction(id: number, tab: string) {
  return (
    <Button component={Link} to={`/sales/invoices/${id}?tab=${tab}#record-payment`} size="compact-md">
      Record payment
    </Button>
  );
}

function AllInvoices({ rows, viewSwitch }: { rows: Invoice[]; viewSwitch: ReactNode }) {
  const [search, setSearch] = useState("");
  const filtered = rows.filter((invoice) => matchesListSearch(search, invoice.number, invoice.customer?.name, invoice.salesOrder?.number));
  return (
    <DataTable
      variant="card"
      id="customer-invoices"
      tabPanel="all"
      listToolbar={{
        label: "Filter invoices",
        viewSwitch,
        search: { label: "Search invoices", placeholder: "Invoice number, customer or sales order", value: search, onChange: setSearch },
        count: { shown: filtered.length, total: rows.length, noun: "invoice" },
        clear: search ? () => setSearch("") : undefined,
        savedViews: {
          storageKey: "customer-invoices",
          current: search ? { search } : {},
          apply: (values) => setSearch(values.search ?? ""),
        },
      }}
      label="Invoices"
      rows={filtered}
      rowKey={(invoice) => invoice.id}
      to={(invoice) => `/sales/invoices/${invoice.id}?tab=all`}
      selectable={{ filename: "invoices-selected.csv", csv: (invoice) => ({ Invoice: invoice.number, Customer: invoice.customer?.name, Order: invoice.salesOrder?.number, Status: invoice.status, Due: formatDate(invoice.dueDate), Total: (invoice.totalCents / 100).toFixed(2), Open: (invoice.openCents / 100).toFixed(2) }) }}
      empty={search.trim() ? "No invoices match this search." : "No invoices yet. Create one from a sales order."}
      columns={[
        { key: "number", label: "Invoice", width: 140, primary: true, strong: true, render: (invoice) => invoice.number },
        { key: "customer", label: "Customer", render: (invoice) => invoice.customer?.name ?? "—" },
        { key: "order", label: "Order", width: 130, render: (invoice) => invoice.salesOrder?.number ?? "—" },
        { key: "due", label: "Due", width: 120, render: (invoice) => formatDate(invoice.dueDate) },
        { key: "status", label: "Status", width: 110, render: (invoice) => invoice.status },
        { key: "open", label: "Open", width: 120, align: "right", strong: true, render: (invoice) => <Money cents={invoice.openCents} /> },
      ]}
      totals={[
        { key: "total", label: "Total", kind: "sum", format: "money", value: (invoice) => invoice.totalCents },
        { key: "open", label: "Balance", kind: "sum", format: "money", value: (invoice) => invoice.openCents },
      ]}
      phoneActions={(invoice) => invoice.status === "POSTED" && invoice.openCents > 0 ? invoicePaymentAction(invoice.id, "all") : null}
      phoneGroup={(invoice) => ({ key: invoice.customer?.id ?? "unassigned", label: invoice.customer?.name ?? "Customer not set" })}
      phone={(invoice, grouped) => ({
        title: grouped ? invoice.number : `${invoice.number} · ${invoice.customer?.name ?? ""}`,
        meta: <span>Due {formatDate(invoice.dueDate)}</span>,
        aside: <><Text fw={600}><Money cents={invoice.openCents} /></Text><StatusPill status={invoice.status} /></>,
      })}
    />
  );
}

export function InvoiceDetail() {
  const formLink = useFormLink();
  const { id } = useParams();
  const { hash } = useLocation();
  const paymentForm = useRef<HTMLDivElement>(null);
  const [params] = useSearchParams();
  const tab = params.get("tab");
  const listUrl = tab === "all" || tab === "unpaid" ? `/sales/invoices?tab=${tab}` : "/sales/invoices";
  const queryClient = useQueryClient();
  const invoice = useQuery({ queryKey: ["customer-invoice", id], queryFn: () => get<Invoice>(`/customer-invoices/${id}`) });
  const eligibility = useReturnableInvoice(id, invoice.data?.status === "POSTED");
  const eligibleQty = eligibility.data?.lines.reduce((qty, line) => qty + returnableUnits(line), 0) ?? 0;
  const [amount, setAmount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [showCustomer, setShowCustomer] = useState(false);
  const amountSteps = useRef<{ increment: () => void; decrement: () => void } | null>(null);
  // Same breakpoint as theme.css: 44px on touch or under 900px, 24px with a mouse.
  const bigHit = useMediaQuery("(pointer: coarse), (max-width: 899px)") ?? false;
  const hit = bigHit ? 44 : 24;
  useEffect(() => {
    if (invoice.data) setAmount(invoice.data.openCents / 100);
  }, [invoice.data]);
  const canPay = invoice.data?.status === "POSTED" && invoice.data.openCents > 0;
  useEffect(() => {
    if (!canPay || hash !== "#record-payment") return;
    const target = paymentForm.current;
    target?.scrollIntoView?.({ block: "start" });
    target?.focus({ preventScroll: true });
  }, [canPay, hash, id]);
  if (invoice.error) return <Problem error={invoice.error} retry={() => void invoice.refetch()} />;
  if (!invoice.data) return <Loading />;
  const current = invoice.data;
  const act = async (work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      toastOk(done);
      setVoiding(false);
      await queryClient.invalidateQueries();
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  const overdue = current.status === "POSTED" && current.openCents > 0 && current.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10);
  return (
    <div className="pi-pilot">
    <Stack gap="md">
      <PageHeader
        back={{ to: listUrl, label: "Invoices" }}
        title={current.number}
        subtitle={`Due ${formatDate(current.dueDate)}`}
        action={<Group>
          <StatusPill status={current.status} />
          {current.status === "POSTED" && eligibility.isSuccess ? <>
            <Text size="sm" c="dimmed">{eligibleQty > 0 ? `${plural(eligibleQty, "unit")} available to return` : "No units available to return"}</Text>
            {eligibleQty > 0 ? <Button component={Link} {...formLink(`/sales/invoices/${current.id}/return`)}>Return items</Button> : null}
          </> : null}
        </Group>}
      />
      <Card title="Addresses" action={current.customer ? (
        <Button className="no-print" variant="default" size="xs" onClick={() => setShowCustomer(true)}>Customer details</Button>
      ) : null}>
        <SimpleGrid cols={{ base: 1, xs: 2 }}>
          <InvoiceAddress label="Bill to" name={current.customer?.name} address={current.billingAddress} />
          <InvoiceAddress label="Ship to" name={current.customer?.name} address={current.shippingAddress} />
        </SimpleGrid>
      </Card>
      {current.customer ? <CustomerBook key={current.customer.id} opened={showCustomer} onClose={() => setShowCustomer(false)} defaultCustomerId={current.customer.id} /> : null}
      <div className="pi-kpis">
        <KpiCard label="Total" value={usd(current.totalCents)} />
        <KpiCard label={current.openCents < 0 ? "Customer credit" : "Open"} value={usd(current.openCents)} tone={overdue ? "warn" : undefined} />
      </div>
      <Card title="Lines">
        <Table>
          <Table.Thead><Table.Tr><Table.Th>Item</Table.Th><Table.Th ta="right">Qty</Table.Th><Table.Th ta="right">Price</Table.Th><Table.Th ta="right">Amount</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>
            {current.lines.map((line) => (
              <Table.Tr key={line.id}>
                <Table.Td>{line.item ? `${line.item.sku} · ${line.item.name}` : "—"}</Table.Td>
                <Table.Td ta="right">{line.qty}</Table.Td>
                <Table.Td ta="right">{usd(line.unitPriceCents)}</Table.Td>
                <Table.Td ta="right"><Money cents={line.amountCents} /></Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Group mt="md" justify="flex-end"><SalesTotals {...current} /></Group>
      </Card>
      {current.salesOrder || current.salesReturns?.length ? (
        <Card title="Related documents">
          <Stack gap="sm">
          {current.salesOrder ? (
            <Group justify="space-between">
              <Anchor component={Link} to={`/sales/orders/${current.salesOrder.id}`}>Sales order {current.salesOrder.number}</Anchor>
            </Group>
          ) : null}
          {(current.salesReturns ?? []).map((doc) => (
            <Group key={doc.id} justify="space-between">
              <Anchor component={Link} to={`/sales/returns/${doc.id}`}>{doc.number}</Anchor>
              <Group gap="xs"><Money cents={doc.totalCents} /><StatusPill status={doc.status} /></Group>
            </Group>
          ))}
          </Stack>
        </Card>
      ) : null}
      <CustomerCashHistory payments={current.payments} refunds={current.refunds} />
      {current.status === "POSTED" && current.openCents < 0 ? (
        <RefundForm route={`/customer-invoices/${current.id}/refunds`} creditCents={current.creditCents ?? 0} />
      ) : null}
      {canPay ? (
        <div id="record-payment" className="record-payment" ref={paymentForm} tabIndex={-1}>
          <Card title="Record payment">
            <Group align="flex-end">
              <NumberInput
                label="Amount $"
                value={amount}
                min={0}
                decimalScale={2}
                hideControls
                handlersRef={amountSteps}
                onChange={(v) => setAmount(Number(v) || 0)}
                w={140 + hit * 2}
                rightSectionWidth={hit * 2}
                rightSectionPointerEvents="all"
                rightSection={
                  <Group gap={0} wrap="nowrap">
                    <ActionIcon type="button" variant="subtle" color="ink" size={hit} aria-label="Decrease amount" onPointerDown={(e) => { e.preventDefault(); amountSteps.current?.decrement(); }}>
                      <IconChevronDown size={16} aria-hidden />
                    </ActionIcon>
                    <ActionIcon type="button" variant="subtle" color="ink" size={hit} aria-label="Increase amount" onPointerDown={(e) => { e.preventDefault(); amountSteps.current?.increment(); }}>
                      <IconChevronUp size={16} aria-hidden />
                    </ActionIcon>
                  </Group>
                }
              />
              <HoldToConfirmButton onConfirm={() => act(() => post(`/customer-invoices/${current.id}/payments`, { amountCents: Math.round(amount * 100) }), "Payment recorded")} busy={busy} disabled={Math.round(amount * 100) <= 0} confirmed="Recording…">
                Hold to record payment
              </HoldToConfirmButton>
            </Group>
          </Card>
        </div>
      ) : null}
      {current.status === "POSTED" && current.paidCents === 0 && current.payments.length === 0 && !current.salesReturns?.some((doc) => doc.status === "POSTED") ? (
        <Card title="Void invoice">
          {voiding ? (
            <Stack gap="sm">
              <Text size="sm">Voiding reverses the invoice entry. Stock that already shipped stays shipped.</Text>
              <HoldToConfirmButton tone="danger" duration={1400} onConfirm={() => act(() => post(`/customer-invoices/${current.id}/void`), `${current.number} voided`)} busy={busy} confirmed="Voiding…">
                Hold to void {current.number}
              </HoldToConfirmButton>
            </Stack>
          ) : <Button variant="default" onClick={() => setVoiding(true)}>Void…</Button>}
        </Card>
      ) : null}
    </Stack>
    </div>
  );
}

type ReceivablesAging = { customers: { customer: AgingParty; totalCents: number; invoices: AgingEntry[] }[] };
