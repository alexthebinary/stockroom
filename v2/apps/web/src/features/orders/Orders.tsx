import { ActionIcon, Button, Group, NumberInput, Select, SimpleGrid, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useMediaQuery } from "@mantine/hooks";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertBanner, Card, KpiCard } from "../../components/Card";
import { DataTable } from "../../components/DataTable";
import { PasteLinesModal, type PastedLine } from "../../components/PasteLines";
import { useBlurErrors } from "../../components/form";
import { orderLifecycleTabs, PageTabs } from "../../components/PageTabs";
import { PullToRefresh } from "../../components/PhoneList";
import { Ruled, RuledRow } from "../../components/Ruled";
import { StatusPill } from "../../components/StatusPill";
import { formatDate, Loading, Money, PageHeader, plural, Problem, toastErr, toastOk, usd } from "../../components/ui";
import { get, post } from "../../lib/api";
import { filterOrders, orderFilterKeys, orderFilterOptions, readOrderFilters, type OrderFilterKey } from "../../lib/orderFilters";
import type { Item, PurchaseOrder, Vendor, Warehouse } from "../../lib/types";

function ReceivingPill({ status, held }: { status: string; held?: number }) {
  if (status === "PARTIAL") return <StatusPill status="PARTIAL" label={held ? "Part received · awaiting bill" : "Part received"} />;
  if (status === "RECEIVED" && held) return <StatusPill status="PENDING_BILL" label="Received · awaiting bill" />;
  return <StatusPill status={status} />;
}

function Axes({ po }: { po: PurchaseOrder }) {
  return (
    <Group gap={6} wrap="wrap">
      <StatusPill status={po.billingStatus} />
      <StatusPill status={po.paymentStatus} />
      <ReceivingPill status={po.receivingStatus} held={po.heldUnits ?? po.lines.reduce((s, l) => s + l.qtyHeld, 0)} />
    </Group>
  );
}

/** Purchase orders. Each shows the WMS doc's three independent statuses: billed, paid, received. */
export function Orders() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const filters = readOrderFilters(searchParams);
  const updateFilter = (key: OrderFilterKey, value: string | null) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value && !(key === "lifecycle" && value === "OPEN")) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  };
  const clearFilters = () => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    orderFilterKeys.forEach((key) => next.delete(key));
    return next;
  });
  const activeCount = (["vendorId", "billingStatus", "paymentStatus", "receivingStatus", "from", "to"] as const).filter((key) => filters[key]).length;
  const orders = useQuery({ queryKey: ["orders", "ALL"], queryFn: () => get<PurchaseOrder[]>("/purchase-orders?lifecycle=ALL") });
  if (orders.error) return <div className="pi-pilot"><PageHeader title="Purchases" /><Problem error={orders.error} retry={orders.refetch} /></div>;
  if (!orders.data) return <div className="pi-pilot"><PageHeader title="Purchases" /><Loading /></div>;
  const filtered = filterOrders(orders.data, filters);
  const tabs = orderLifecycleTabs(filterOrders(orders.data, { ...filters, lifecycle: "ALL" }));
  const vendors = [...new Map(orders.data.flatMap((po) => po.vendor ? [[String(po.vendor.id), po.vendor.name] as const] : [])).entries()]
    .map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  return (
    <div className="pi-pilot">
      <PullToRefresh onRefresh={orders.refetch}>
        <PageHeader
          title="Purchases"
          subtitle="Orders to vendors, deliveries and bills."
          action={
            <Button component={Link} to="/orders/new" leftSection={<IconPlus size={18} aria-hidden="true" />}>
              New
            </Button>
          }
        />
        <Stack gap="md" className="pi-bills-list">
          <PageTabs tabs={tabs} value={filters.lifecycle} onChange={(value) => updateFilter("lifecycle", value)} label="Order views">
            {(viewSwitch) => (
              <DataTable
                tabPanel={filters.lifecycle}
                listToolbar={{
                  label: "Filter purchase orders",
                  viewSwitch,
                  search: { label: "Search orders", placeholder: "PO number, vendor, item SKU or name", value: filters.search, onChange: (value) => updateFilter("search", value) },
                  count: { shown: filtered.length, total: orders.data.length, noun: "order" },
                  filterCount: activeCount,
                  clear: activeCount > 0 || filters.search ? clearFilters : undefined,
                  savedViews: {
                    storageKey: "orders",
                    current: Object.fromEntries(orderFilterKeys.flatMap((key) => (searchParams.get(key) ? [[key, searchParams.get(key)!] as const] : []))),
                    apply: (values) => setSearchParams((current) => {
                      const next = new URLSearchParams(current);
                      orderFilterKeys.forEach((key) => next.delete(key));
                      for (const [key, value] of Object.entries(values)) next.set(key, value);
                      return next;
                    }, { replace: true }),
                  },
                  filters: (
                    <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 6 }}>
                      <Select label="Vendor" placeholder="All vendors" data={vendors} value={filters.vendorId || null} onChange={(value) => updateFilter("vendorId", value)} searchable clearable nothingFoundMessage="No vendors found" />
                      <Select label="Billing" placeholder="All billing statuses" data={orderFilterOptions.billingStatus} value={filters.billingStatus || null} onChange={(value) => updateFilter("billingStatus", value)} clearable />
                      <Select label="Payment" placeholder="All payment statuses" data={orderFilterOptions.paymentStatus} value={filters.paymentStatus || null} onChange={(value) => updateFilter("paymentStatus", value)} clearable />
                      <Select label="Receiving" placeholder="All receiving statuses" data={orderFilterOptions.receivingStatus} value={filters.receivingStatus || null} onChange={(value) => updateFilter("receivingStatus", value)} clearable />
                      <TextInput type="date" label="Created from" value={filters.from} onChange={(event) => updateFilter("from", event.currentTarget.value)} />
                      <TextInput type="date" label="Created to" value={filters.to} onChange={(event) => updateFilter("to", event.currentTarget.value)} />
                    </SimpleGrid>
                  ),
                }}
                id="orders"
                prefetch={(po) => void queryClient.prefetchQuery({ queryKey: ["order", String(po.id)], queryFn: () => get(`/purchase-orders/${po.id}`), staleTime: 30_000 })}
                label="Purchase orders"
                rows={filtered}
                rowKey={(po) => po.id}
                to={(po) => `/orders/${po.id}`}
                selectable={{ filename: "orders-selected.csv", csv: (po) => ({ Order: po.number, Vendor: po.vendor?.name, Created: formatDate(po.createdAt), By: po.createdBy, Billing: po.billingStatus, Payment: po.paymentStatus, Receiving: po.receivingStatus, Total: ((po.totalEstimateCents ?? 0) / 100).toFixed(2) }) }}
                empty={orders.data.length ? "No orders match these filters." : <><div>No orders yet. Create one, or let the dock open one by scanning a surprise delivery.</div><Button component={Link} to="/orders/new" size="compact-md" mt="sm">New purchase order</Button></>}
                columns={[
                  { key: "number", label: "Order", width: 112, primary: true, strong: true, render: (po) => po.number },
                  { key: "vendor", label: "Vendor", minWidth: 168, render: (po) => po.vendor?.name ?? "Vendor not set" },
                  { key: "date", label: "Created", width: 124, render: (po) => formatDate(po.createdAt) },
                  { key: "by", label: "By", width: 132, render: (po) => (po.source === "SCAN" ? "Dock" : po.createdBy) },
                  { key: "billing", label: "Billing", width: 108, render: (po) => <StatusPill status={po.billingStatus} /> },
                  { key: "payment", label: "Payment", width: 102, render: (po) => <StatusPill status={po.paymentStatus} /> },
                  { key: "receiving", label: "Receiving", width: 204, render: (po) => <ReceivingPill status={po.receivingStatus} held={po.heldUnits ?? po.lines.reduce((s, l) => s + l.qtyHeld, 0)} /> },
                  { key: "total", label: "Total", width: 116, align: "right", strong: true, render: (po) => <Money cents={po.totalEstimateCents} /> },
                ]}
                totals={[{
                  key: "total",
                  label: "Estimate total",
                  kind: "sum",
                  format: "money",
                  value: (po) => po.totalEstimateCents ?? po.lines.reduce((s, l) => s + l.qtyOrdered * l.unitCostCents, 0),
                }]}
                phoneGroup={(po) => ({ key: po.vendorId ?? "unassigned", label: po.vendor?.name ?? "Vendor not set" })}
                phone={(po, grouped) => ({
                  title: grouped ? po.number : `${po.number} · ${po.vendor?.name ?? "Vendor not set"}`,
                  meta: (
                    <Stack gap={6} mt={4}>
                      <span>
                        {po.source === "SCAN" ? "Opened at the dock" : `By ${po.createdBy}`} · {formatDate(po.createdAt)}
                        {po.lifecycle !== "OPEN" ? ` · ${po.lifecycle.toLowerCase()}` : ""}
                      </span>
                      <Axes po={po} />
                    </Stack>
                  ),
                  aside: <Text fw={600}><Money cents={po.totalEstimateCents} /></Text>,
                })}
              />
            )}
          </PageTabs>
        </Stack>
      </PullToRefresh>
    </div>
  );
}

/** One paste row per barcode so a UPC matches as well as a SKU. */
function pasteItems(list: Item[]) {
  return list.flatMap((item) => {
    const codes = [...new Set((item.barcodes ?? []).map((barcode) => barcode.code.trim()).filter((code) => code !== ""))];
    if (codes.length === 0) return [{ id: item.id, sku: item.sku, name: item.name }];
    return codes.map((barcode) => ({ id: item.id, sku: item.sku, name: item.name, barcode }));
  });
}

export function NewOrder() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const vendors = useQuery({ queryKey: ["vendors", "SUPPLIER"], queryFn: () => get<Vendor[]>("/vendors?kind=SUPPLIER") });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([{ itemId: null as string | null, qty: 1, cost: 0 }]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const form = useBlurErrors();
  // Phones stack each line, so every line carries its own labels; a wide screen labels the first row only.
  const stacked = useMediaQuery("(max-width: 899px)") ?? false;
  const total = lines.reduce((s, l) => s + l.qty * Math.round(l.cost * 100), 0);
  const valid = Boolean(vendorId) && lines.every((l) => l.itemId);
  const loadError = vendors.error ?? warehouses.error ?? items.error;
  const save = async () => {
    if (busy || !form.submit(valid)) return;
    setBusy(true);
    setFailed("");
    try {
      const po = await post<PurchaseOrder>("/purchase-orders", {
        vendorId: Number(vendorId),
        warehouseId: Number(warehouseId ?? warehouses.data?.[0]?.id),
        notes: notes || undefined,
        lines: lines.map((l) => ({ itemId: Number(l.itemId), qtyOrdered: l.qty, unitCostCents: Math.round(l.cost * 100) })),
      });
      toastOk(`${po.number} created`);
      await queryClient.invalidateQueries();
      navigate(`/orders/${po.id}`);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  const pickItem = (i: number, value: string | null) => {
    const item = items.data?.find((x) => String(x.id) === value);
    setLines(lines.map((l, j) => (j === i ? { ...l, itemId: value, cost: item ? item.lastCostCents / 100 : l.cost } : l)));
  };
  const orderable = (items.data ?? []).filter((item) => !item.isBundle);
  const applyPasted = (matched: PastedLine[]) => {
    const byId = new Map(orderable.map((item) => [item.id, item]));
    const incoming = matched.map((line) => {
      const item = byId.get(line.item.id);
      const cents = line.amountCents ?? item?.lastCostCents ?? 0;
      return { itemId: String(line.item.id), qty: line.qty, cost: cents / 100 };
    });
    setLines((current) => {
      const first = current[0];
      const dropBlank = first != null && first.itemId == null && first.qty === 1 && first.cost === 0;
      return [...(dropBlank ? current.slice(1) : current), ...incoming];
    });
  };
  const label = (i: number, text: string) => (stacked || i === 0 ? { label: text } : { "aria-label": `${text}, line ${i + 1}` });
  return (
    <div className="pi-pilot">
      <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Stack gap="md" maw={880}>
          <PageHeader back={{ to: "/orders", label: "Purchases" }} title="New purchase order" subtitle="Choose a vendor, warehouse, and the items to order." />
          {loadError ? <Problem error={loadError} retry={() => { void vendors.refetch(); void warehouses.refetch(); void items.refetch(); }} /> : null}
          <Card title="Vendor and delivery">
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Select
                label="Vendor" withAsterisk placeholder={vendors.isLoading ? "Loading vendors…" : "Choose a vendor"} disabled={vendors.isLoading}
                data={(vendors.data ?? []).map((v) => ({ value: String(v.id), label: v.name }))} value={vendorId} onChange={setVendorId} searchable
                nothingFoundMessage="No vendor by that name. Add one in Settings, Warehouses & vendors."
                onBlur={form.blur("vendor")} error={form.show("vendor", vendorId ? null : "Choose the vendor this order goes to.")}
              />
              <Select label="Deliver to" disabled={warehouses.isLoading} data={(warehouses.data ?? []).map((w) => ({ value: String(w.id), label: w.name }))} value={warehouseId ?? (warehouses.data?.[0] ? String(warehouses.data[0].id) : null)} onChange={setWarehouseId} allowDeselect={false} />
            </SimpleGrid>
          </Card>
          <Card title="Order lines" subtitle="Items, quantities, and expected unit cost.">
            <Stack gap="sm" role="group" aria-label="Order lines">
              {lines.map((line, i) => (
                <div key={i} className="form-line" data-labelled={stacked || i === 0 ? "true" : undefined}>
                  <Select
                    {...label(i, "Item")} withAsterisk={stacked || i === 0} placeholder={items.isLoading ? "Loading items…" : "Search by SKU or name"} disabled={items.isLoading}
                    data={(items.data ?? []).filter((it) => !it.isBundle).map((it) => ({ value: String(it.id), label: `${it.sku} · ${it.name}` }))} value={line.itemId} onChange={(v) => pickItem(i, v)} searchable
                    nothingFoundMessage="No item matches. Add it in Stock first."
                    onBlur={form.blur(`item-${i}`)} error={form.show(`item-${i}`, line.itemId ? null : lines.length > 1 ? "Choose an item, or remove this line." : "Choose the item to order.")}
                  />
                  <NumberInput {...label(i, "Qty")} role="spinbutton" value={line.qty} min={1} allowDecimal={false} hideControls inputMode="numeric" onChange={(v) => setLines(lines.map((l, j) => (j === i ? { ...l, qty: Number(v) || 1 } : l)))} />
                  <NumberInput {...label(i, "Unit $")} role="spinbutton" value={line.cost} min={0} decimalScale={2} hideControls inputMode="decimal" onChange={(v) => setLines(lines.map((l, j) => (j === i ? { ...l, cost: Number(v) || 0 } : l)))} />
                  <ActionIcon className="form-line-remove" variant="subtle" color="ink" size={44} onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1} aria-label={lines.length === 1 ? "Remove line (an order needs at least one)" : `Remove line ${i + 1}`}>
                    <IconTrash size={18} aria-hidden="true" />
                  </ActionIcon>
                </div>
              ))}
              <Group>
                <Button variant="light" leftSection={<IconPlus size={16} aria-hidden="true" />} onClick={() => setLines([...lines, { itemId: null, qty: 1, cost: 0 }])}>
                  Add line
                </Button>
                <Button variant="default" disabled={items.isLoading} onClick={() => setPasteOpen(true)}>Paste lines</Button>
              </Group>
            </Stack>
          </Card>
          <PasteLinesModal
            opened={pasteOpen}
            onClose={() => setPasteOpen(false)}
            title="Paste lines"
            kind="cost"
            items={pasteItems(orderable)}
            applyLabel="Add lines"
            onApply={applyPasted}
          />
          <Card title="Notes and summary">
            <Stack gap="md">
              <Textarea label="Notes" description="Optional. Shown on the order." value={notes} onChange={(e) => setNotes(e.currentTarget.value)} autosize minRows={2} />
              {failed ? (
                <AlertBanner tone="error" action={null}>
                  The order was not created: {failed} Nothing was saved; fix it and press Create order again.
                </AlertBanner>
              ) : null}
              <Group justify="space-between" align="center" wrap="wrap" gap="sm" pt="md" style={{ borderTop: "1px solid var(--line)" }}>
                <Text fw={600} aria-live="polite" style={{ fontVariantNumeric: "tabular-nums" }}>Estimated {usd(total)}</Text>
                <Button size="md" type="submit" loading={busy}>
                  Create order
                </Button>
              </Group>
            </Stack>
          </Card>
        </Stack>
      </form>
    </div>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const po = useQuery({ queryKey: ["order", id], queryFn: () => get<PurchaseOrder & { bills: { id: number; number: string; status: string; kind: string; totalCents: number }[]; receipts: { id: number; number: string; state: string; receivedAt: string; receivedBy: string }[]; freightBills?: { id: number; number: string; status: string; totalCents: number; vendorName: string | null; shareCents: number | null }[]; warehouse: Warehouse }>(`/purchase-orders/${id}`) });
  if (po.error) return <div className="pi-pilot"><Problem error={po.error} retry={po.refetch} /></div>;
  if (!po.data) return <div className="pi-pilot"><Loading /></div>;
  const p = po.data;
  const draftBill = async () => {
    try {
      const bill = await post<{ id: number }>("/bills", { poId: p.id });
      await queryClient.invalidateQueries();
      navigate(`/bills/${bill.id}`);
    } catch (error) {
      toastErr(error);
    }
  };
  const inventoryBills = p.bills.filter((b) => b.kind === "INVENTORY");
  const unbilled = p.lines.some((l) => l.qtyOrdered > l.qtyBilled) && !p.bills.some((b) => b.status === "DRAFT");
  const heldUnits = p.heldUnits ?? p.lines.reduce((s, l) => s + l.qtyHeld, 0);
  const orderedUnits = p.lines.reduce((s, l) => s + l.qtyOrdered, 0);
  const receivedUnits = p.lines.reduce((s, l) => s + l.qtyReceived, 0);
  const totalEstimateCents = p.totalEstimateCents ?? p.lines.reduce((s, l) => s + l.qtyOrdered * l.unitCostCents, 0);
  return (
    <div className="pi-pilot">
      <PageHeader back={{ to: "/orders", label: "Purchases" }} title={p.number} subtitle={p.vendor?.name ?? "Vendor not set"} action={<Axes po={p} />} />
      <Stack gap="md">
        <div className="pi-kpis">
          <KpiCard label="Order total" value={usd(totalEstimateCents)} />
          <KpiCard label="Units received" value={`${receivedUnits} of ${orderedUnits}`} />
          <KpiCard label="Awaiting bill" value={plural(heldUnits, "unit")} tone={heldUnits > 0 ? "warn" : undefined} />
        </div>
        {heldUnits > 0 && unbilled ? (
          <AlertBanner action={<Button size="compact-md" variant="default" onClick={draftBill}>Enter bill</Button>}>
            {plural(heldUnits, "unit")} received at the dock and awaiting a vendor bill
          </AlertBanner>
        ) : null}
        <Card
          title="Order lines"
          subtitle={<>To {p.warehouse.name} · {p.source === "SCAN" ? "opened at the dock" : `by ${p.createdBy}`} · {formatDate(p.createdAt)}{p.lifecycle !== "OPEN" ? ` · ${p.lifecycle.toLowerCase()}` : ""}</>}
        >
          {p.notes ? <Text size="sm" c="dimmed" mb="sm">{p.notes}</Text> : null}
          <DataTable
            label="Order lines"
            rows={p.lines}
            rowKey={(l) => l.id}
            empty="No lines on this order."
            columns={[
              {
                key: "item",
                label: "Item",
                primary: true,
                strong: true,
                minWidth: 180,
                render: (l) => (
                  <>
                    {l.item?.name ?? `Item #${l.itemId}`}
                    {l.addedAtDock ? (
                      <Text span size="xs" c="dimmed">
                        {" "}
                        · added at the dock
                      </Text>
                    ) : null}
                  </>
                ),
              },
              { key: "ordered", label: "Ordered", width: 96, align: "right", render: (l) => l.qtyOrdered },
              { key: "received", label: "Received", width: 96, align: "right", render: (l) => l.qtyReceived },
              {
                key: "held",
                label: "Awaiting bill",
                width: 120,
                align: "right",
                render: (l) => (l.qtyHeld ? <Text span inherit c="var(--warn-fg)" fw={600}>{l.qtyHeld}</Text> : "—"),
              },
              { key: "billed", label: "Billed", width: 96, align: "right", render: (l) => l.qtyBilled },
              { key: "unit", label: "Unit", width: 110, align: "right", strong: true, render: (l) => <Money cents={l.unitCostCents} /> },
            ]}
            phone={(l) => ({
              title: (
                <>
                  {l.item?.name ?? `Item #${l.itemId}`}
                  {l.addedAtDock ? <Text span size="xs" c="dimmed" fw={400}> · added at the dock</Text> : null}
                </>
              ),
              meta: (
                <>
                  Ordered {l.qtyOrdered} · Received {l.qtyReceived} · Billed {l.qtyBilled}
                  {l.qtyHeld ? <Text span inherit c="var(--warn-fg)"> · {plural(l.qtyHeld, "unit")} awaiting bill</Text> : null}
                </>
              ),
              aside: <Text fw={600}><Money cents={l.unitCostCents} /></Text>,
            })}
          />
        </Card>
        <h2 className="pi-subheading">Related documents</h2>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          <Card title="Bills">
            <Ruled label="Bills" empty="No vendor bills yet.">
              {inventoryBills.map((b) => (
                <RuledRow
                  key={b.id}
                  to={`/bills/${b.id}`}
                  title={b.number}
                  aside={
                    <Group gap="xs" wrap="nowrap">
                      <Money cents={b.totalCents} />
                      <StatusPill status={b.status} />
                    </Group>
                  }
                />
              ))}
            </Ruled>
            {unbilled ? (
              <Button mt="sm" variant="light" onClick={draftBill}>
                Enter the vendor's bill
              </Button>
            ) : null}
          </Card>
          <Card title="Warehouse receipts">
            <Ruled label="Warehouse receipts" empty="Nothing received yet.">
              {p.receipts.map((r) => (
                <RuledRow
                  key={r.id}
                  to={`/receipts/${r.id}`}
                  title={r.number}
                  meta={`${formatDate(r.receivedAt)} · ${r.receivedBy}`}
                  aside={<StatusPill status={r.state} label={r.state === "PARTIAL" ? "Part billed" : undefined} />}
                />
              ))}
            </Ruled>
          </Card>
          <Card title="Freight-in bills">
            <Ruled label="Freight-in bills" empty="No freight bill covers this order yet.">
              {(p.freightBills ?? []).map((b) => (
                <RuledRow
                  key={b.id}
                  to={`/bills/${b.id}`}
                  title={b.number}
                  meta={b.vendorName ?? undefined}
                  aside={
                    <Group gap="xs" wrap="nowrap">
                      <Text size="sm" fw={600}>
                        <Money cents={b.totalCents} />
                        {b.shareCents != null && b.shareCents !== b.totalCents ? ` (${usd(b.shareCents)} to this order)` : ""}
                      </Text>
                      <StatusPill status={b.status} />
                    </Group>
                  }
                />
              ))}
            </Ruled>
            <Button mt="sm" variant="light" component={Link} to={`/bills/freight/new?po=${p.id}`}>
              Add a freight bill
            </Button>
          </Card>
        </SimpleGrid>
      </Stack>
    </div>
  );
}
