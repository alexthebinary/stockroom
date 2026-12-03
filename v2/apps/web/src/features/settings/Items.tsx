import { ActionIcon, Autocomplete, Button, Group, Input, Menu, Modal, NumberInput, Select, SimpleGrid, Stack, Text, TextInput } from "@mantine/core";
import type { CSSProperties } from "react";
import { useDebouncedValue } from "@mantine/hooks";
import { IconDownload, IconTrash, IconUpload } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertBanner } from "../../components/Card";
import { useBlurErrors } from "../../components/form";
import { useFormLink } from "../../components/FormSheet";
import { PullToRefresh } from "../../components/PhoneList";
import { PageTabPanel, PageTabs } from "../../components/PageTabs";
import { StatusPill } from "../../components/StatusPill";
import { Loading, PageHeader, Problem, plural, toastErr, toastOk, usd } from "../../components/ui";
import { DataTable } from "../../components/DataTable";
import { ListToolbar } from "../../components/ListToolbar";
import { usePhone } from "../../lib/phone";
import { get, patch, post, put } from "../../lib/api";
import type { Item, Vendor, Warehouse } from "../../lib/types";
import { cmToIn, formatMeasurements, inToCm, kgToLb, lbToKg } from "../../lib/units";
import { TransferList, TransferWarehouseNotice } from "../stock/Transfers";

const sheetStyles = {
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

function SaveAlert({ title, detail }: { title: string; detail: string }) {
  return <AlertBanner tone="error" action={null}>{title}. {detail}</AlertBanner>;
}

type Valuation = { rows: { itemId: number; onHand: number; held: number; transferInTransit?: number; valueCents: number; averageCents: number }[] };
type ReceiptRow = { id: number; number: string; state: string; receivedAt: string; receivedBy: string; po: { number: string }; lines: { qty: number }[] };
type ShipmentRow = { number: string; date: string; actor: string; units: number; valueCents: number; order: { id: number; number: string } | null; customer: { id: number; name: string } | null };
type OtherTx = { number: string; type: string; date: string; qty: number; lines: number; actor: string };
type Facets = { brands: string[]; categories: string[] };
const STOCK_TABS = [
  { value: "inventory", label: "Inventory" },
  { value: "receipts", label: "Warehouse receipts" },
  { value: "shipments", label: "Warehouse Issues" },
  { value: "adjustments", label: "Stock adjustments" },
  { value: "transfers", label: "Transfers" },
] as const;

type ListedItem = Item & { onHand?: number; held?: number; transferInTransit?: number };

function stockFigures(item: ListedItem, row: { onHand: number; held: number; transferInTransit?: number } | undefined, scoped: boolean) {
  if (scoped) {
    return {
      onHand: item.isBundle ? (item.available ?? 0) : (item.onHand ?? 0),
      held: item.held ?? 0,
      transferInTransit: item.transferInTransit ?? 0,
    };
  }
  return {
    onHand: item.isBundle ? (item.available ?? 0) : (row?.onHand ?? 0),
    held: row?.held ?? 0,
    transferInTransit: row?.transferInTransit ?? 0,
  };
}

/** One CSV line of the Stock page's "Export CSV". */
export function stockCsvRow(i: Item, v?: Valuation["rows"][number]) {
  return { SKU: i.sku, Name: i.name, Bundle: i.isBundle ? "Yes" : "No", Brand: i.brand, Category: i.category, "On hand": i.isBundle ? (i.available ?? 0) : (v?.onHand ?? 0), "Awaiting bill": v?.held ?? 0, "Price": i.priceCents != null ? (i.priceCents / 100).toFixed(2) : "" };
}

/** Find an item: what's on the shelf, what's waiting for a bill, and its codes. Filter by brand and category. */
export function Items() {
  const formLink = useFormLink();
  const phone = usePhone();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const tab = STOCK_TABS.find(({ value }) => value === requestedTab)?.value ?? "inventory";
  const [search, setSearch] = useState("");
  const [brand, setBrand] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [editing, setEditing] = useState<Item | null>(null);
  const [adding, setAdding] = useState(false);
  const [bundleForm, setBundleForm] = useState<Item | "new" | null>(null);
  const [bundleSeed, setBundleSeed] = useState<Row[] | null>(null);
  const [shipping, setShipping] = useState<Item | null>(null);
  const [debounced] = useDebouncedValue(search, 250);
  const vendors = useQuery({ queryKey: ["vendors"], queryFn: () => get<Vendor[]>("/vendors"), enabled: phone && tab === "inventory" });
  const facets = useQuery({ queryKey: ["item-facets"], queryFn: () => get<Facets>("/items/facets") });
  const transferWarehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses"), enabled: tab === "inventory" || tab === "transfers" });
  const requestedWarehouse = searchParams.get("warehouse");
  const realWarehouses = (transferWarehouses.data ?? []).filter((warehouse) => !warehouse.isSample);
  const warehouseId = realWarehouses.length > 1 && realWarehouses.some((warehouse) => String(warehouse.id) === requestedWarehouse)
    ? requestedWarehouse
    : null;
  const setWarehouse = (value: string | null) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (!value || value === "all") next.delete("warehouse");
      else next.set("warehouse", value);
      return next;
    }, { replace: true });
  };
  const narrowed = Boolean(debounced || brand || category);
  const listQuery = new URLSearchParams();
  if (debounced) listQuery.set("search", debounced);
  if (brand) listQuery.set("brand", brand);
  if (category) listQuery.set("category", category);
  if (warehouseId) listQuery.set("warehouseId", warehouseId);
  const items = useQuery({
    queryKey: ["items", debounced, brand, category, warehouseId],
    queryFn: () => get<ListedItem[]>(`/items${listQuery.size ? `?${listQuery}` : ""}`),
    placeholderData: (previousData, previousQuery) => (previousQuery?.queryKey[4] === warehouseId ? previousData : undefined),
  });
  const catalog = useQuery({
    queryKey: ["items", "", null, null, warehouseId ?? ""],
    queryFn: () => get<ListedItem[]>(`/items${warehouseId ? `?warehouseId=${warehouseId}` : ""}`),
    enabled: tab === "inventory" && narrowed,
  });
  const catalogCount = narrowed ? catalog.data?.length : items.data?.length;
  // The catalog endpoint caps results at 200, so a full page does not give us a total.
  const totalItems = catalogCount != null && catalogCount < 200 ? catalogCount : undefined;
  const valuation = useQuery({ queryKey: ["valuation"], queryFn: () => get<Valuation>("/reports/valuation") });
  const receipts = useQuery({ queryKey: ["receipts"], queryFn: () => get<ReceiptRow[]>("/receipts") });
  const shipments = useQuery({ queryKey: ["sales-shipments"], queryFn: () => get<ShipmentRow[]>("/sales-shipments") });
  const otherTx = useQuery({ queryKey: ["other-transactions"], queryFn: () => get<OtherTx[]>("/other-transactions") });
  const refreshItems = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["items"] }),
      queryClient.invalidateQueries({ queryKey: ["item-facets"] }),
    ]);
  };
  const refreshList = {
    inventory: () => Promise.all([items.refetch(), valuation.refetch(), facets.refetch(), vendors.refetch(), transferWarehouses.refetch(), ...(narrowed ? [catalog.refetch()] : [])]),
    receipts: receipts.refetch,
    shipments: shipments.refetch,
    adjustments: otherTx.refetch,
    transfers: () => Promise.all([transferWarehouses.refetch(), queryClient.refetchQueries({ queryKey: ["transfers"], type: "active" })]),
  }[tab];
  const stockRows = valuation.data?.rows ?? [];
  const warehouseRows = warehouseId ? (narrowed ? catalog.data : items.data) : undefined;
  const onHandUnits = warehouseRows
    ? warehouseRows.reduce((sum, item) => sum + stockFigures(item, undefined, true).onHand, 0)
    : stockRows.reduce((sum, row) => sum + row.onHand, 0);
  const awaitingBill = warehouseRows
    ? warehouseRows.reduce((sum, item) => sum + (item.held ?? 0), 0)
    : stockRows.reduce((sum, row) => sum + row.held, 0);
  const inventoryValue = stockRows.reduce((sum, row) => sum + row.valueCents, 0);
  const filterCount = Number(Boolean(brand)) + Number(Boolean(category)) + Number(Boolean(warehouseId));
  const figuresFor = (item: ListedItem) => stockFigures(item, stockRows.find((row) => row.itemId === item.id), Boolean(warehouseId));
  const csvInput = useRef<HTMLInputElement>(null);
  const inventoryToolbar = {
    label: "Filter stock",
    search: { label: "Search stock", placeholder: "Search name, SKU, brand or barcode", value: search, onChange: setSearch },
    filterCount,
    count: items.data ? { shown: items.data.length, total: totalItems, noun: "item" } : undefined,
    clear: filterCount || search ? () => { setSearch(""); setBrand(null); setCategory(null); setWarehouse(null); } : undefined,
    viewsExtra: (
      <>
        <Menu.Label>Import items</Menu.Label>
        <Menu.Item leftSection={<IconUpload size={16} />} onClick={() => csvInput.current?.click()}>Upload CSV</Menu.Item>
        <Menu.Item leftSection={<IconDownload size={16} />} component="a" href={ITEM_CSV_TEMPLATE} download="items-template.csv">Download template</Menu.Item>
      </>
    ),
    savedViews: {
      storageKey: "stock",
      current: Object.fromEntries([["search", search], ["brand", brand ?? ""], ["category", category ?? ""], ["warehouse", warehouseId ?? ""]].filter(([, value]) => value)),
      apply: (view: Record<string, string>) => { setSearch(view.search ?? ""); setBrand(view.brand || null); setCategory(view.category || null); setWarehouse(view.warehouse || null); },
    },
    filters: (
      <SimpleGrid cols={{ base: 1, xs: 2 }}>
        {realWarehouses.length > 1 ? (
          <Select
            label="Warehouse"
            data={[{ value: "all", label: "All warehouses" }, ...realWarehouses.map((warehouse) => ({ value: String(warehouse.id), label: warehouse.name }))]}
            value={warehouseId ?? "all"}
            onChange={setWarehouse}
            allowDeselect={false}
          />
        ) : null}
        <Select label="Brand" placeholder="All brands" data={facets.data?.brands ?? []} value={brand} onChange={setBrand} clearable searchable />
        <Select label="Category" placeholder="All categories" data={facets.data?.categories ?? []} value={category} onChange={setCategory} clearable searchable />
      </SimpleGrid>
    ),
  };
  const closeProps = { "aria-label": "Close", style: phone ? { minWidth: 44, minHeight: 44 } : undefined };
  return (
    <>
      <title>Stock · Profit.Doctor</title>
      <ItemCsvImport onImported={refreshItems} input={csvInput} />
      <div className="pi-pilot">
      <PullToRefresh onRefresh={refreshList}>
      <PageHeader
        title="Stock"
        subtitle={
          warehouseId
            ? (warehouseRows ? `${plural(onHandUnits, "unit")} on hand` : "Catalog, receipts, shipments, adjustments and transfers.")
            : (valuation.data ? `${plural(onHandUnits, "unit")} on hand · ${usd(inventoryValue)}` : "Catalog, receipts, shipments, adjustments and transfers.")
        }
        action={{
        inventory: <Group gap="xs" wrap="wrap">
          <Button onClick={() => setAdding(true)}>+ Add item</Button>
          <Button variant="light" onClick={() => setBundleForm("new")}>Create bundle</Button>
        </Group>,
        receipts: <Button component={Link} to="/receive">Receive</Button>,
        shipments: null,
        adjustments: <Button component={Link} {...formLink("/adjustments/new")}>New adjustment</Button>,
        transfers: (transferWarehouses.data?.length ?? 0) >= 2 ? <Button component={Link} {...formLink("/transfers/new")}>New transfer</Button> : null,
      }[tab]} />
      <Stack gap="md">
        {(warehouseId ? warehouseRows != null : Boolean(valuation.data)) && awaitingBill > 0 ? (
          <AlertBanner action={<Link className="pi-card-link" to="/bills">Review bills</Link>}>
            {plural(awaitingBill, "unit")} {awaitingBill === 1 ? "is" : "are"} awaiting a bill
          </AlertBanner>
        ) : null}
      <PageTabs tabs={[...STOCK_TABS]} value={tab} label="Stock views" onChange={(v) => setSearchParams((current) => {
        const next = new URLSearchParams(current);
        if (v === "inventory") next.delete("tab");
        else next.set("tab", v);
        return next;
      }, { replace: true })}>
      {(viewSwitch) => (
      <>
      {tab !== "inventory" ? viewSwitch : items.error ? (
        <>
          <ListToolbar {...inventoryToolbar} viewSwitch={viewSwitch} />
          <PageTabPanel value="inventory" className="tab-fade"><Problem error={items.error} retry={() => items.refetch()} /></PageTabPanel>
        </>
      ) : (
      <DataTable
        variant="card"
        id="stock-inventory"
        tabPanel="inventory"
        listToolbar={{ ...inventoryToolbar, viewSwitch }}
        label="Inventory"
        rows={items.data ?? []}
        rowKey={(i) => i.id}
        empty={items.data ? (brand || category || debounced || warehouseId ? "No items match these filters." : <><div>No items yet. Add one, or import a CSV.</div><Button size="compact-md" mt="sm" onClick={() => setAdding(true)}>+ Add item</Button></>) : <Loading />}
        onOpen={(i) => (i.isBundle ? setBundleForm(i) : setEditing(i))}
        selectable={{
          filename: "stock-selected.csv",
          csv: (i) => stockCsvRow(i, warehouseId
            ? { itemId: i.id, onHand: figuresFor(i).onHand, held: figuresFor(i).held, valueCents: 0, averageCents: 0 }
            : valuation.data?.rows.find((r) => r.itemId === i.id)),
          actions: (picked, clear) => {
            const parts = picked.filter((i) => !i.isBundle && i.trackingMode !== "SERIAL");
            return (
              <>
                <Button size="compact-md" variant="default" component={Link} to={`/labels?items=${picked.map((i) => i.id).join(",")}`}>Print labels</Button>
                {parts.length >= 2 ? (
              <Button size="compact-md" variant="light" onClick={() => { setBundleSeed(parts.map((i) => ({ itemId: String(i.id), qty: 1 }))); setBundleForm("new"); clear(); }}>Create bundle from {parts.length}</Button>
                ) : null}
              </>
            );
          },
        }}
        columns={[
          { key: "name", label: "Item", primary: true, strong: true, render: (i) => <>{i.name}{i.isBundle ? <span className="tag">Bundle</span> : null}</> },
          { key: "sku", label: "SKU", width: 170, mono: true, render: (i) => i.sku },
          { key: "bc", label: "Brand · Category", width: 190, render: (i) => [i.brand, i.category].filter(Boolean).join(" · ") || "—" },
          { key: "qty", label: "On hand", width: 160, align: "right", strong: true, render: (i) => {
            const stock = figuresFor(i);
            return <>{stock.onHand}{i.isBundle ? <span className="unit"> avail.</span> : null}
              {!i.isBundle && stock.transferInTransit ? <span className="unit"> · {stock.transferInTransit} in transfer</span> : null}</>;
          } },
          { key: "held", label: "Awaiting bill", width: 110, align: "right", render: (i) => {
            const stock = figuresFor(i);
            return !i.isBundle && stock.held ? <span className="warn" title="Counted at the dock, awaiting a bill">{stock.held}</span> : "—";
          } },
          { key: "price", label: "Price", width: 80, align: "right", render: (i) => (i.priceCents != null ? `$${(i.priceCents / 100).toFixed(2)}` : "—") },
          { key: "act", label: "Actions", width: 76, action: true, srOnly: true, align: "right", render: (i) => (i.isBundle ? <Button size="compact-sm" variant="light" onClick={() => setShipping(i)} aria-label={`Ship ${i.name}`}>Ship</Button> : null) },
        ]}
        phoneActions={(i) => <Button size="compact-md" component={Link} to={`/labels?items=${i.id}`} aria-label={`Print label for ${i.name}`}>Print label</Button>}
        phoneGroup={(i) => {
          const vendor = vendors.data?.find((entry) => entry.id === i.defaultVendorId);
          return { key: vendor?.id ?? "unassigned", label: vendor?.name ?? "Vendor not set" };
        }}
        phone={(i) => {
          const stock = figuresFor(i);
          const detail = [
            i.isBundle ? "Bundle" : null,
            i.sku + (i.isBundle ? ` · ${i.components?.map((c) => `${c.qty}× ${c.name}`).join(" + ")}` : ""),
            i.barcodes?.length ? i.barcodes.map((b) => b.raw).join(", ") : null,
            formatMeasurements(i),
            [i.brand, i.category].filter(Boolean).join(" · ") || null,
          ].filter(Boolean).join(" · ");
          return {
            title: i.name,
            meta: detail,
            aside: (
              <>
                <span className="fig">{stock.onHand}</span>
                <span className="fig-unit">{i.isBundle ? "available" : "on hand"}{i.priceCents != null ? ` · $${(i.priceCents / 100).toFixed(2)}` : ""}</span>
                {!i.isBundle && stock.held ? <span className="fig-unit fig-warn">{stock.held} awaiting bill</span> : null}
                {!i.isBundle && stock.transferInTransit ? <span className="fig-unit">{stock.transferInTransit} in transfer</span> : null}
                {i.isBundle ? <Button className="row-action" size="sm" variant="light" onClick={(e) => { e.stopPropagation(); setShipping(i); }} aria-label={`Ship ${i.name}`}>Ship</Button> : null}
                {!phone ? <Button className="row-action" size="sm" variant="subtle" component={Link} to={`/labels?items=${i.id}`} aria-label={`Print label for ${i.name}`}>Print label</Button> : null}
              </>
            ),
          };
        }}
      />
      )}
      <PageTabPanel value="receipts" className="tab-fade">
      <section aria-label="Warehouse receipts">
        {receipts.error ? <Problem error={receipts.error} retry={() => receipts.refetch()} /> : (
        <DataTable
          variant="card"
          id="stock-receipts"
          phoneInset
          prefetch={(r) => void queryClient.prefetchQuery({ queryKey: ["receipt", String(r.id)], queryFn: () => get(`/receipts/${r.id}`), staleTime: 30_000 })}
          label="Warehouse receipts"
          rows={receipts.data ?? []}
          rowKey={(r) => r.id}
          to={(r) => `/receipts/${r.id}`}
          selectable={{ filename: "receipts-selected.csv", csv: (r) => ({ Receipt: r.number, Order: r.po.number, Received: new Date(r.receivedAt).toLocaleDateString(), By: r.receivedBy, Status: r.state, Units: r.lines.reduce((n, l) => n + l.qty, 0) }) }}
          empty={receipts.data ? "No warehouse receipts yet." : <Loading />}
          columns={[
            { key: "number", label: "Receipt", primary: true, strong: true, render: (r) => r.number },
            { key: "po", label: "Order", width: 130, render: (r) => r.po.number },
            { key: "date", label: "Received", width: 130, render: (r) => new Date(r.receivedAt).toLocaleDateString() },
            { key: "by", label: "By", width: 140, render: (r) => r.receivedBy },
            { key: "status", label: "Status", width: 150, render: (r) => <StatusPill status={r.state} label={r.state === "PARTIAL" ? "Part posted" : undefined} /> },
            { key: "units", label: "Units", width: 90, align: "right", strong: true, render: (r) => r.lines.reduce((n, l) => n + l.qty, 0) },
          ]}
          phone={(r) => {
            const units = r.lines.reduce((n, l) => n + l.qty, 0);
            return {
              title: r.number,
              meta: `${r.po.number} · ${new Date(r.receivedAt).toLocaleDateString()} · ${r.receivedBy}`,
              aside: <><span className="fig">{units}</span><span className="fig-unit">{units === 1 ? "unit" : "units"}</span><StatusPill status={r.state} label={r.state === "PARTIAL" ? "Part posted" : undefined} /></>,
            };
          }}
        />
        )}
      </section>
      </PageTabPanel>
      <PageTabPanel value="shipments" className="tab-fade">
      <section aria-label="Warehouse Issues">
        {shipments.error ? <Problem error={shipments.error} retry={() => shipments.refetch()} /> : (
        <DataTable
          variant="card"
          id="stock-shipments"
          label="Warehouse Issues"
          rows={shipments.data ?? []}
          rowKey={(s) => s.number}
          to={(s) => `/sales/orders/${s.order?.id ?? ""}`}
          selectable={{ filename: "shipments-selected.csv", csv: (s) => ({ Shipment: s.number, Order: s.order?.number ?? "", Customer: s.customer?.name ?? "", Shipped: new Date(s.date).toLocaleDateString(), By: s.actor, Units: s.units }) }}
          empty={shipments.data ? "No warehouse issues yet." : <Loading />}
          columns={[
            { key: "number", label: "Shipment", primary: true, strong: true, render: (s) => s.number },
            { key: "order", label: "Order", width: 130, render: (s) => s.order?.number ?? "—" },
            { key: "customer", label: "Customer", width: 180, render: (s) => s.customer?.name ?? "—" },
            { key: "date", label: "Shipped", width: 130, render: (s) => new Date(s.date).toLocaleDateString() },
            { key: "by", label: "By", width: 140, render: (s) => s.actor },
            { key: "units", label: "Units", width: 90, align: "right", strong: true, render: (s) => s.units },
          ]}
          phoneGroup={(s) => ({ key: s.customer?.id ?? "unassigned", label: s.customer?.name ?? "No customer" })}
          phone={(s, grouped) => ({
            title: s.number,
            meta: `${s.order?.number ?? "—"} · ${grouped ? "" : `${s.customer?.name ?? "No customer"} · `}${new Date(s.date).toLocaleDateString()} · ${s.actor}`,
            aside: <><span className="fig">{s.units}</span><span className="fig-unit">{s.units === 1 ? "unit" : "units"}</span></>,
          })}
        />
        )}
      </section>
      </PageTabPanel>
      <PageTabPanel value="adjustments" className="tab-fade">
      <section aria-label="Stock adjustments">
        {otherTx.error ? <Problem error={otherTx.error} retry={() => otherTx.refetch()} /> : (
        <DataTable
          variant="card"
          id="stock-adjustments"
          phoneInset
          phoneGroup={(t) => ({ key: t.type, label: t.type })}
          label="Stock adjustments"
          rows={otherTx.data ?? []}
          rowKey={(t) => t.number}
          to={(t) => `/adjustments/${encodeURIComponent(t.number)}`}
          selectable={{ filename: "adjustments-selected.csv", csv: (t) => ({ Document: t.number, Type: t.type, Date: new Date(t.date).toLocaleDateString(), By: t.actor, "Net change": t.qty }) }}
          empty={otherTx.data ? "No stock adjustments yet." : <Loading />}
          columns={[
            { key: "number", label: "Document", primary: true, strong: true, render: (t) => t.number },
            { key: "type", label: "Type", width: 230, render: (t) => t.type },
            { key: "date", label: "Date", width: 130, render: (t) => new Date(t.date).toLocaleDateString() },
            { key: "by", label: "By", width: 140, render: (t) => t.actor },
            { key: "qty", label: "Net change", width: 110, align: "right", strong: true, render: (t) => `${t.qty > 0 ? "+" : ""}${t.qty}` },
          ]}
          phone={(t) => ({
            title: t.number,
            meta: `${t.type} · ${new Date(t.date).toLocaleDateString()} · ${t.actor}`,
            aside: <><span className="fig">{t.qty > 0 ? "+" : ""}{t.qty}</span><span className="fig-unit">{Math.abs(t.qty) === 1 ? "unit" : "units"}</span></>,
          })}
        />
        )}
      </section>
      </PageTabPanel>
      <PageTabPanel value="transfers" className="tab-fade">
        <Stack gap="md">
          {transferWarehouses.error ? <Problem error={transferWarehouses.error} retry={() => transferWarehouses.refetch()} /> : null}
          {transferWarehouses.data && transferWarehouses.data.length < 2 ? <TransferWarehouseNotice /> : null}
          <TransferList />
        </Stack>
      </PageTabPanel>
      </>
      )}
      </PageTabs>
      </Stack>
      </PullToRefresh>
      </div>
      <Modal styles={sheetStyles} closeButtonProps={closeProps} opened={adding || editing != null} onClose={() => { setEditing(null); setAdding(false); }} title={itemModalTitle(editing != null)} size="lg">
        {adding || editing ? (
          <EditItem
            key={editing?.id ?? "new"}
            item={editing}
            facets={facets.data}
            onSaved={async () => {
              setEditing(null);
              setAdding(false);
              toastOk(editing ? "Item saved" : "Item added");
              await refreshItems();
            }}
          />
        ) : null}
      </Modal>
      <Modal styles={sheetStyles} closeButtonProps={closeProps} opened={bundleForm != null} onClose={() => { setBundleForm(null); setBundleSeed(null); }} title={bundleForm && bundleForm !== "new" ? `Edit ${bundleForm.sku}` : "Create bundle"} size="lg">
        {bundleForm ? (
          <BundleForm
            key={bundleForm === "new" ? "new" : bundleForm.id}
            bundle={bundleForm === "new" ? null : bundleForm}
            seed={bundleForm === "new" ? bundleSeed : null}
            onSaved={async () => {
              const wasEdit = bundleForm !== "new";
              setBundleForm(null);
              toastOk(wasEdit ? "Bundle saved" : "Bundle created");
              await refreshItems();
            }}
          />
        ) : null}
      </Modal>
      <Modal styles={sheetStyles} closeButtonProps={closeProps} opened={shipping != null} onClose={() => setShipping(null)} title={shipping ? `Ship ${shipping.name}` : "Ship bundle"}>
        {shipping ? (
          <ShipBundle
            key={shipping.id}
            bundle={shipping}
            onShipped={async (docNumber) => {
              setShipping(null);
              toastOk(`Shipped (${docNumber})`);
              await Promise.all([refreshItems(), queryClient.invalidateQueries({ queryKey: ["valuation"] })]);
            }}
          />
        ) : null}
      </Modal>
    </>
  );
}

export const TX_KINDS = {
  OPENING: { label: "Opening stock", entry: "Dr Inventory asset · Cr Opening balance equity" },
  GAIN: { label: "Inventory adjustment gain", entry: "Dr Inventory asset · Cr Inventory adjustment gain" },
  LOSS: { label: "Inventory adjustment loss", entry: "Dr Inventory adjustment loss · Cr Inventory asset" },
  RECLASS: { label: "Inventory reclassification", entry: "Moves quantity and cost to a new item; the inventory asset total does not change" },
} as const;
type TxKind = keyof typeof TX_KINDS;
const TX_CHOICES = (Object.keys(TX_KINDS) as TxKind[]).map((value) => ({ value, label: TX_KINDS[value].label }));

export function NewAdjustment({ onClose }: { onClose: () => void }) {
  const [params] = useSearchParams();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState(() => TX_CHOICES.find(({ value }) => value === params.get("kind")?.toUpperCase())?.value ?? "GAIN");
  return <NewTransaction key={kind} kind={kind} onChangeKind={setKind} onPosted={async (docNumber) => {
    toastOk(`Posted ${docNumber}`);
    await Promise.all(["items", "item-facets", "valuation", "other-transactions"]
      .map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    onClose();
  }} />;
}

/** Opening stock, or a found (gain) / lost (loss) adjustment: one item line, posted to stock and the journal together. */
export function NewTransaction({ kind, onChangeKind, onPosted }: {
  kind: TxKind;
  onChangeKind?: (kind: TxKind) => void;
  onPosted: (docNumber: string) => Promise<void>;
}) {
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const valuation = useQuery({ queryKey: ["valuation"], queryFn: () => get<Valuation>("/reports/valuation") });
  const [itemId, setItemId] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [qty, setQty] = useState<number | string>(1);
  const [unitCost, setUnitCost] = useState<number | string>("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [newSku, setNewSku] = useState("");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const form = useBlurErrors();
  const choices = (items.data ?? []).filter((i) => !i.isBundle && i.trackingMode !== "SERIAL");
  const wid = warehouseId ?? (warehouses.data?.length === 1 ? String(warehouses.data[0]!.id) : null);
  const n = wholeOrNull(qty) ?? 0;
  const avg = valuation.data?.rows.find((r) => String(r.itemId) === itemId)?.averageCents;
  const cost = unitCost === "" ? null : Math.round(Number(unitCost) * 100);
  const unit = kind === "LOSS" || kind === "RECLASS" ? (avg ?? 0) : (cost ?? avg ?? 0);
  const needsCost = kind === "OPENING";
  const dateOk = kind !== "OPENING" || !Number.isNaN(new Date(`${date}T12:00:00`).getTime());
  const notesOk = kind === "OPENING" || kind === "RECLASS" || notes.trim().length >= 3;
  const costOk = !needsCost || (cost != null && !Number.isNaN(cost));
  const reclassOk = kind !== "RECLASS" || (newSku.trim() !== "" && newName.trim() !== "");
  const valid = Boolean(itemId && wid && n > 0 && costOk && notesOk && dateOk && reclassOk);
  const post_ = async () => {
    if (busy || !form.submit(valid)) return;
    setBusy(true);
    setFailed("");
    try {
      const base = { itemId: Number(itemId), warehouseId: Number(wid) };
      const result = kind === "RECLASS"
        ? await post<{ docNumber: string }>("/reclassifications", { ...base, qty: n, newSku: newSku.trim(), newName: newName.trim(), reason: notes.trim() || undefined })
        : kind === "OPENING"
        ? await post<{ docNumber: string }>("/setup/opening-stock", { date: new Date(`${date}T12:00:00`).toISOString(), notes: notes.trim() || undefined, lines: [{ ...base, qty: n, unitCostCents: cost! }] })
        : await post<{ docNumber: string }>("/adjustments", { ...base, qty: kind === "LOSS" ? -n : n, unitCostCents: kind === "GAIN" && cost != null ? cost : undefined, reason: notes.trim() });
      await onPosted(result.docNumber);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void post_(); }}>
    <Stack gap="md">
      <section className="pi-card" style={{ background: "var(--canvas)", border: 0 }}>
        <Stack gap="sm">
          {onChangeKind ? <Select label="Transaction type" value={kind} data={TX_CHOICES} disabled={busy}
            allowDeselect={false} onChange={(value) => { if (value) onChangeKind(value as TxKind); }} /> : null}
          <Text size="sm" c="dimmed">{TX_KINDS[kind].entry}. Posting is final; fix a mistake with a reversing adjustment.</Text>
        </Stack>
      </section>
      <Stack gap="sm">
      <Select
        label="Item" withAsterisk searchable
        placeholder={items.isLoading ? "Loading…" : "Choose an item"}
        disabled={items.isLoading}
        data={choices.map((i) => ({ value: String(i.id), label: `${i.name} (${i.sku})` }))}
        value={itemId} onChange={setItemId}
        onBlur={form.blur("item")}
        error={form.show("item", itemId ? null : "Choose the item.")}
      />
      <Select
        label="Warehouse" withAsterisk
        placeholder={warehouses.isLoading ? "Loading…" : "Choose a warehouse"}
        disabled={warehouses.isLoading}
        data={(warehouses.data ?? []).map((w) => ({ value: String(w.id), label: `${w.name} (${w.code})` }))}
        value={wid} onChange={setWarehouseId}
        onBlur={form.blur("warehouse")}
        error={form.show("warehouse", wid ? null : "Choose the warehouse.")}
      />
      <Group grow align="flex-start">
        <NumberInput
          label="Quantity" withAsterisk value={qty} onChange={setQty} min={1} allowDecimal={false} allowNegative={false}
          hideControls inputMode="numeric"
          onBlur={form.blur("qty")}
          error={form.show("qty", n > 0 ? null : "Enter a quantity of at least 1.")}
        />
        {kind === "LOSS" || kind === "RECLASS" ? (
          <NumberInput label="Unit cost" value={avg != null ? avg / 100 : ""} readOnly prefix="$" decimalScale={2} hideControls inputMode="decimal" description={kind === "RECLASS" ? "Moves at average cost" : "Leaves at average cost"} />
        ) : (
          <NumberInput
            label="Unit cost" withAsterisk={needsCost} value={unitCost} onChange={setUnitCost} min={0} prefix="$" decimalScale={2} allowNegative={false}
            hideControls inputMode="decimal"
            description={needsCost ? undefined : "Blank = average cost"}
            onBlur={form.blur("cost")}
            error={form.show("cost", !needsCost || costOk ? null : "Enter the unit cost.")}
          />
        )}
      </Group>
      {kind === "RECLASS" ? (
        <>
          <TextInput
            label="New SKU" withAsterisk value={newSku} onChange={(e) => setNewSku(e.currentTarget.value)} maxLength={64}
            onBlur={form.blur("newSku")} error={form.show("newSku", newSku.trim() ? null : "Enter the new SKU.")}
          />
          <TextInput
            label="New item name" withAsterisk value={newName} onChange={(e) => setNewName(e.currentTarget.value)}
            onBlur={form.blur("newName")} error={form.show("newName", newName.trim() ? null : "Enter the new item name.")}
          />
        </>
      ) : null}
      <Text size="sm">Amount: <b>${((unit * n) / 100).toFixed(2)}</b></Text>
      {kind === "OPENING" ? (
        <TextInput
          label="Transaction date" withAsterisk type="date" value={date} onChange={(e) => setDate(e.currentTarget.value)}
          onBlur={form.blur("date")}
          error={form.show("date", dateOk ? null : "Enter the transaction date.")}
        />
      ) : null}
      <TextInput
        label={kind === "OPENING" || kind === "RECLASS" ? "Notes" : "Notes (why)"}
        withAsterisk={kind !== "OPENING" && kind !== "RECLASS"}
        value={notes} onChange={(e) => setNotes(e.currentTarget.value)} maxLength={300}
        onBlur={form.blur("notes")}
        error={form.show("notes", notesOk ? null : "Type why this adjustment happened, at least 3 characters.")}
      />
      </Stack>
      {failed ? <SaveAlert title="This was not posted" detail={`${failed} Nothing was saved; fix it and press Post again.`} /> : null}
      <Button type="submit" style={{ minHeight: 44 }} loading={busy}>Post</Button>
    </Stack>
    </form>
  );
}

type Row = { itemId: string; qty: number | string };

/** Create or edit a bundle: one fixed recipe of plain items. */
function BundleForm({ bundle, seed, onSaved }: { bundle: Item | null; seed?: Row[] | null; onSaved: () => Promise<void> }) {
  const all = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const [name, setName] = useState(bundle?.name ?? "");
  const [sku, setSku] = useState("");
  const [price, setPrice] = useState<number | string>(bundle?.priceCents != null ? bundle.priceCents / 100 : "");
  const [rows, setRows] = useState<Row[]>(bundle?.components?.length ? bundle.components.map((c) => ({ itemId: String(c.id), qty: c.qty })) : seed?.length ? seed : [{ itemId: "", qty: 1 }]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const errors = useBlurErrors();
  const valuation = useQuery({ queryKey: ["valuation"], queryFn: () => get<Valuation>("/reports/valuation") });
  const choices = (all.data ?? []).filter((i) => !i.isBundle && i.trackingMode !== "SERIAL");
  const byId = (id: string) => choices.find((i) => String(i.id) === id);
  const onHand = (id: string) => valuation.data?.rows.filter((r) => String(r.itemId) === id).reduce((s, r) => s + r.onHand, 0) ?? 0;
  const filled = rows.filter((r) => r.itemId && Number(r.qty) > 0);
  const canMake = filled.length ? Math.min(...filled.map((r) => Math.floor(onHand(r.itemId) / Number(r.qty)))) : 0;
  const hint = filled.reduce((s, r) => s + (byId(r.itemId)?.lastCostCents ?? 0) * Number(r.qty), 0);
  const setRow = (index: number, change: Partial<Row>) => setRows(rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
  const valid = Boolean(name.trim()) && (bundle != null || Boolean(sku.trim())) && filled.length > 0;
  const save = async () => {
    if (busy || !errors.submit(valid)) return;
    setBusy(true);
    setFailed("");
    try {
      const components = filled.map((r) => ({ itemId: Number(r.itemId), qty: Number(r.qty) }));
      const priceCents = price === "" ? null : Math.round(Number(price) * 100);
      if (bundle) await patch(`/bundles/${bundle.id}`, { name, priceCents, components });
      else await post("/bundles", { sku: sku.trim(), name, priceCents, components });
      await onSaved();
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <Stack gap="md">
      <Stack gap="sm">
      {!bundle ? (
        <TextInput
          label="SKU" withAsterisk value={sku} onChange={(e) => setSku(e.currentTarget.value)} maxLength={64}
          onBlur={errors.blur("sku")}
          error={errors.show("sku", sku.trim() ? null : "Type a SKU for this bundle.")}
        />
      ) : null}
      <TextInput
        label="Name" withAsterisk value={name} onChange={(e) => setName(e.currentTarget.value)}
        onBlur={errors.blur("name")}
        error={errors.show("name", name.trim() ? null : "Type the bundle's name.")}
      />
      <NumberInput label="Price ($, optional)" value={price} onChange={setPrice} min={0} decimalScale={2} allowNegative={false} hideControls inputMode="decimal" description={hint > 0 ? `Components last cost add up to $${(hint / 100).toFixed(2)} (a hint only)` : undefined} />
      <Input.Wrapper label="Recipe" withAsterisk>
        <Stack gap="xs">
          {rows.map((row, index) => (
            <Group key={index} gap="xs" wrap="nowrap" align="flex-end">
              <Select
                aria-label={`Component ${index + 1}`}
                placeholder={all.isLoading ? "Loading…" : "Search an item"}
                disabled={all.isLoading}
                searchable
                style={{ flex: 1 }}
                data={choices.map((i) => ({ value: String(i.id), label: `${i.name} · ${i.sku}`, disabled: rows.some((r, j) => j !== index && r.itemId === String(i.id)) }))}
                value={row.itemId || null}
                onChange={(value) => setRow(index, { itemId: value ?? "" })}
                onBlur={errors.blur(`item-${index}`)}
                error={errors.show(`item-${index}`, filled.length > 0 || row.itemId ? null : rows.length > 1 ? "Choose an item, or remove this line." : "Choose an item for this bundle.")}
              />
              <NumberInput
                aria-label={`Quantity ${index + 1}`} w={80} min={1} allowDecimal={false} allowNegative={false} hideControls inputMode="numeric"
                value={row.qty} onChange={(qty) => setRow(index, { qty })}
                onBlur={errors.blur(`qty-${index}`)}
                error={errors.show(`qty-${index}`, filled.length > 0 || !row.itemId || Number(row.qty) > 0 ? null : "Enter a quantity of at least 1.")}
              />
              <ActionIcon variant="subtle" color="gray" aria-label={rows.length === 1 ? "Remove component (a bundle needs at least one)" : `Remove component ${index + 1}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, i) => i !== index))}>
                <IconTrash size={18} aria-hidden="true" />
              </ActionIcon>
            </Group>
          ))}
          <Group>
            <Button size="xs" variant="subtle" type="button" onClick={() => setRows([...rows, { itemId: "", qty: 1 }])}>+ Add component</Button>
          </Group>
        </Stack>
      </Input.Wrapper>
      <Text size="sm" fw={600}>Can make {canMake}</Text>
      </Stack>
      {failed ? <SaveAlert title="The bundle was not saved" detail={`${failed} Nothing was saved; fix it and press Save again.`} /> : null}
      <Button type="submit" style={{ minHeight: 44 }} loading={busy}>Save</Button>
    </Stack>
    </form>
  );
}

function ShipBundle({ bundle, onShipped }: { bundle: Item; onShipped: (docNumber: string) => Promise<void> }) {
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [qty, setQty] = useState<number | string>(1);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const form = useBlurErrors();
  const wid = warehouseId ?? (warehouses.data?.length === 1 ? String(warehouses.data[0]!.id) : null);
  const available = wid ? (bundle.availableByWarehouse?.[wid] ?? 0) : null;
  const qtyOk = Number(qty) >= 1;
  const referenceOk = reference.trim().length >= 3;
  const valid = Boolean(wid) && qtyOk && referenceOk;
  const ship = async () => {
    if (busy || !form.submit(valid)) return;
    setBusy(true);
    setFailed("");
    try {
      const result = await post<{ docNumber: string }>(`/bundles/${bundle.id}/ship`, { warehouseId: Number(wid), qty: Number(qty), reference: reference.trim() });
      await onShipped(result.docNumber);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void ship(); }}>
    <Stack gap="md">
      <Stack gap="sm">
      <Select
        label="Warehouse" withAsterisk
        placeholder={warehouses.isLoading ? "Loading…" : "Choose a warehouse"}
        disabled={warehouses.isLoading}
        data={(warehouses.data ?? []).map((w) => ({ value: String(w.id), label: `${w.name} (${w.code})` }))}
        value={wid} onChange={setWarehouseId}
        onBlur={form.blur("warehouse")}
        error={form.show("warehouse", wid ? null : "Choose the warehouse to ship from.")}
      />
      <NumberInput
        label="How many" withAsterisk value={qty} onChange={setQty} min={1} allowDecimal={false} allowNegative={false} hideControls inputMode="numeric"
        description={available != null ? `Can make ${available} here` : undefined}
        onBlur={form.blur("qty")}
        error={form.show("qty", qtyOk ? null : "Enter how many to ship, at least 1.")}
      />
      <TextInput
        label="Reference" withAsterisk placeholder="e.g. order number" value={reference} onChange={(e) => setReference(e.currentTarget.value)} maxLength={300}
        onBlur={form.blur("reference")}
        error={form.show("reference", referenceOk ? null : "Type a reference of at least 3 characters.")}
      />
      </Stack>
      {failed ? <SaveAlert title="The shipment was not recorded" detail={`${failed} Nothing was saved; fix it and press Ship again.`} /> : null}
      <Button type="submit" style={{ minHeight: 44 }} loading={busy}>Ship</Button>
    </Stack>
    </form>
  );
}

const wholeOrNull = (value: number | string) => {
  if (value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

export const itemModalTitle = (editing: boolean) => (editing ? "Item details" : "Add item");

export const itemSaveBody = (form: {
  sku: string; name: string; serialNumber: string; modelNumber: string; weightLb: number | string; lengthIn: number | string;
  widthIn: number | string; heightIn: number | string; brand: string; category: string; defaultVendorId: string | null;
  reorderPoint: number | string; reorderQty: number | string;
}) => ({
  sku: form.sku.trim(),
  name: form.name,
  serialNumber: form.serialNumber,
  modelNumber: form.modelNumber,
  weightKg: form.weightLb === "" ? null : lbToKg(Number(form.weightLb)),
  lengthCm: form.lengthIn === "" ? null : inToCm(Number(form.lengthIn)),
  widthCm: form.widthIn === "" ? null : inToCm(Number(form.widthIn)),
  heightCm: form.heightIn === "" ? null : inToCm(Number(form.heightIn)),
  brand: form.brand,
  category: form.category,
  defaultVendorId: form.defaultVendorId ? Number(form.defaultVendorId) : null,
  reorderPoint: wholeOrNull(form.reorderPoint),
  reorderQty: wholeOrNull(form.reorderQty),
});

export function EditItem({ item, facets, onSaved }: { item: Item | null; facets: Facets | undefined; onSaved: () => Promise<void> }) {
  const vendors = useQuery({ queryKey: ["vendors", "SUPPLIER"], queryFn: () => get<Vendor[]>("/vendors?kind=SUPPLIER") });
  const [form, setForm] = useState({
    sku: item?.sku ?? "",
    name: item?.name ?? "",
    serialNumber: item?.serialNumber ?? "",
    modelNumber: item?.modelNumber ?? "",
    weightLb: item?.weightKg != null ? kgToLb(item.weightKg) : "",
    lengthIn: item?.lengthCm != null ? cmToIn(item.lengthCm) : "",
    widthIn: item?.widthCm != null ? cmToIn(item.widthCm) : "",
    heightIn: item?.heightCm != null ? cmToIn(item.heightCm) : "",
    brand: item?.brand ?? "",
    category: item?.category ?? "",
    defaultVendorId: item?.defaultVendorId != null ? String(item.defaultVendorId) : null as string | null,
    reorderPoint: (item?.reorderPoint ?? "") as number | string,
    reorderQty: (item?.reorderQty ?? "") as number | string,
  });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const errors = useBlurErrors();
  const valid = Boolean(form.name.trim()) && Boolean(form.sku.trim());
  const save = async () => {
    if (busy || !errors.submit(valid)) return;
    setBusy(true);
    setFailed("");
    try {
      const body = itemSaveBody(form);
      if (item) await put(`/items/${item.id}`, body);
      else await post("/items", body);
      await onSaved();
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
      <TextInput
        label="SKU" withAsterisk value={form.sku} onChange={(e) => setForm({ ...form, sku: e.currentTarget.value })} maxLength={64}
        onBlur={errors.blur("sku")}
        error={errors.show("sku", form.sku.trim() ? null : "Type a SKU for this item.")}
      />
      <TextInput
        label="Name" withAsterisk style={{ gridColumn: "1 / -1" }} value={form.name} onChange={(e) => setForm({ ...form, name: e.currentTarget.value })}
        onBlur={errors.blur("name")}
        error={errors.show("name", form.name.trim() ? null : "Type the item's name.")}
      />
      <TextInput type="text" label="Serial number" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.currentTarget.value })} maxLength={60} />
      <TextInput type="text" label="Model number" value={form.modelNumber} onChange={(e) => setForm({ ...form, modelNumber: e.currentTarget.value })} maxLength={60} />
      <NumberInput label="Weight (lb)" value={form.weightLb} onChange={(weightLb) => setForm({ ...form, weightLb })} min={0} allowNegative={false} step={0.1} hideControls inputMode="decimal" />
      <Input.Wrapper label="Length × Width × Height (in)" style={{ gridColumn: "1 / -1" }}>
        <Group grow gap="xs" wrap="nowrap">
          <NumberInput aria-label="Length (in)" placeholder="Length" value={form.lengthIn} onChange={(lengthIn) => setForm({ ...form, lengthIn })} min={0} allowNegative={false} hideControls inputMode="decimal" />
          <NumberInput aria-label="Width (in)" placeholder="Width" value={form.widthIn} onChange={(widthIn) => setForm({ ...form, widthIn })} min={0} allowNegative={false} hideControls inputMode="decimal" />
          <NumberInput aria-label="Height (in)" placeholder="Height" value={form.heightIn} onChange={(heightIn) => setForm({ ...form, heightIn })} min={0} allowNegative={false} hideControls inputMode="decimal" />
        </Group>
      </Input.Wrapper>
      <Autocomplete label="Brand" placeholder="e.g. XAG" data={facets?.brands ?? []} value={form.brand} onChange={(brand) => setForm({ ...form, brand })} maxLength={60} />
      <Autocomplete label="Category" placeholder="e.g. Chargers" data={facets?.categories ?? []} value={form.category} onChange={(category) => setForm({ ...form, category })} maxLength={60} />
      <Select
        label="Default vendor"
        placeholder={vendors.isLoading ? "Loading…" : "None"}
        disabled={vendors.isLoading}
        clearable searchable
        data={(vendors.data ?? []).map((vendor) => ({ value: String(vendor.id), label: vendor.name }))}
        value={form.defaultVendorId}
        onChange={(defaultVendorId) => setForm({ ...form, defaultVendorId })}
      />
      <NumberInput label="Reorder minimum" value={form.reorderPoint} onChange={(reorderPoint) => setForm({ ...form, reorderPoint })} min={0} allowDecimal={false} allowNegative={false} hideControls inputMode="numeric" />
      <NumberInput label="Reorder quantity" value={form.reorderQty} onChange={(reorderQty) => setForm({ ...form, reorderQty })} min={0} allowDecimal={false} allowNegative={false} hideControls inputMode="numeric" />
      </SimpleGrid>
      {failed ? <SaveAlert title="The item was not saved" detail={`${failed} Nothing was saved; fix it and press Save again.`} /> : null}
      <Button className="modal-save" type="submit" style={{ minHeight: 44 }} loading={busy}>
        Save
      </Button>
    </Stack>
    </form>
  );
}

type ImportRow = { row: number; ok: boolean; error?: string; data?: { sku: string; name: string } };
type ImportResult = { commit: boolean; results: ImportRow[] };
const ITEM_CSV_COLUMNS = "sku,name,weight_kg,length_cm,width_cm,height_cm,brand,category,barcode,pack_qty,tracking,vendor,vendor_sku,cost";

const ITEM_CSV_TEMPLATE = `data:text/csv;charset=utf-8,${encodeURIComponent(`${ITEM_CSV_COLUMNS}\r\n`)}`;

/** The import flow. Its triggers live in the Views menu: a hidden file input, opened through `input`. */
function ItemCsvImport({ onImported, input }: { onImported: () => Promise<void>; input: RefObject<HTMLInputElement | null> }) {
  const [preview, setPreview] = useState<{ csv: string; filename: string; rows: ImportRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    try {
      const csv = await file.text();
      const result = await post<ImportResult>("/import/items", { csv, commit: false });
      setPreview({ csv, filename: file.name, rows: result.results });
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const commit = async () => {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const result = await post<ImportResult>("/import/items", { csv: preview.csv, commit: true });
      if (result.commit) {
        toastOk(`Imported ${result.results.length} items`);
        setPreview(null);
        await onImported();
      } else {
        setPreview({ ...preview, rows: result.results });
      }
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  const bad = preview?.rows.filter((row) => !row.ok).length ?? 0;
  const count = preview?.rows.filter((row) => row.ok).length ?? 0;

  return (
    <>
      <input ref={input} type="file" accept=".csv,text/csv" hidden aria-hidden="true" tabIndex={-1} disabled={busy} onChange={(event) => void pick(event.currentTarget.files?.[0] ?? null)} />
      <Modal styles={sheetStyles} opened={preview != null} onClose={() => { if (!busy) setPreview(null); }} title="Import items" size="lg" closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy} closeButtonProps={{ "aria-label": "Close", style: { minWidth: 44, minHeight: 44 } }}>
        {preview ? (
          <Stack gap="md">
            <div>
              <Text fw={600} size="sm">{preview.filename}</Text>
              <Text size="sm" c="dimmed">This import adds new items. Edit existing SKUs individually. Nothing is saved until you confirm.</Text>
            </div>
            <Text size="sm">{count} items to add{bad ? ` · ${bad} rows need fixing` : ""}</Text>
            {bad > 0 ? <AlertBanner tone="warn" action={null}>Fix the row errors in your CSV, then cancel and upload the corrected file.</AlertBanner> : null}
            <DataTable
              variant="card"
              label="Import preview"
              rows={preview.rows}
              rowKey={(row) => row.row}
              empty="No rows in this file."
              columns={[
                { key: "row", label: "Row", width: 72, render: (row) => row.row },
                { key: "sku", label: "SKU", primary: true, mono: true, render: (row) => row.data?.sku ?? "—" },
                { key: "name", label: "Name", minWidth: 140, render: (row) => row.data?.name ?? "—" },
                { key: "result", label: "Result", render: (row) => row.ok ? <StatusPill status="POSTED" label="Add" /> : <StatusPill status="FAILED" label="Fix" /> },
              ]}
              phone={(row) => ({
                title: row.data?.sku ?? `Row ${row.row}`,
                meta: row.ok ? row.data?.name ?? "No name" : row.error ?? "Fix this row",
                aside: <StatusPill status={row.ok ? "POSTED" : "FAILED"} label={row.ok ? "Add" : "Fix"} />,
              })}
            />
            <Group justify="flex-end">
              <Button variant="default" style={{ minHeight: 44 }} onClick={() => setPreview(null)} disabled={busy}>Cancel</Button>
              <Button style={{ minHeight: 44 }} onClick={commit} loading={busy} disabled={bad > 0 || count === 0}>Import {count} items</Button>
            </Group>
          </Stack>
        ) : null}
      </Modal>
    </>
  );
}
