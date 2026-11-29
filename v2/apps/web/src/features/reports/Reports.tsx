import { EVENTS, type EventType } from "@pi/domain";
import { Alert, Button, Card, Checkbox, Group, NativeSelect, Select, Stack, Table, Tabs, Text, TextInput } from "@mantine/core";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { IconAlertTriangle, IconCircleCheck, IconDownload } from "@tabler/icons-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { plural, formatDate, Loading, Money, PageHeader, Problem, toastErr, toastOk, usd } from "../../components/ui";
import { DataTable } from "../../components/DataTable";
import { get, post } from "../../lib/api";
import { downloadCsv, toCsv, type CsvCell } from "../../lib/csv";
import type { JournalEntry, Warehouse } from "../../lib/types";

type Books = { sound: boolean; problems: string[]; figures: Record<string, number> };
type Tb = { rows: { id: number; code: string; name: string; isHeader: boolean; parentId: number | null; debitCents: number; creditCents: number }[]; totalDebitCents: number; totalCreditCents: number };
type Valuation = { rows: { itemId: number; sku: string; name: string; brand?: string | null; category?: string | null; onHand: number; held: number; valueCents: number; averageCents: number; glCents: number; varianceCents: number }[]; totalValueCents: number; totalGlCents: number };
type BundleReport = { rows: { itemId: number; sku: string; name: string; onHand: number; averageCents: number; valueCents: number; components: { itemId: number; sku: string; name: string; qtyPerBundle: number; onHand: number; averageCents: number }[] }[] };
type ToReceive = {
  orders: { poId: number; poNumber: string; billingStatus: string; vendor: { name: string } | null; warehouse: { id: number; code: string; name: string } | null; days: number; units: number; valueCents: number; lines: { lineId: number; item: { name: string; sku: string }; ordered: number; received: number; outstanding: number; billed: boolean }[] }[];
  totalUnits: number;
  totalValueCents: number;
};
type Held = { poId: number; poNumber: string; vendor: { name: string } | null; item: { name: string; sku: string }; qtyHeld: number; estimateCents: number; receivedAt: string; days: number }[];
type InventoryMovement = { rows: { id: number; itemId: number; transactionDate: string; type: string; transaction: string; transactionUrl: string | null; sku: string; name: string; brand: string | null; category: string | null; inboundQty: number; outboundQty: number; endingBalance: number }[] };
type ReorderRow = {
  item: { id: number; sku: string; name: string };
  onHand: number;
  onOrder: number;
  reorderPoint: number;
  reorderQty: number | null;
  suggestedQty: number;
  vendor: { id: number; name: string } | null;
};
type ReorderReportData = { rows: ReorderRow[] };
type ReorderCreated = { orders: { id: number; number: string }[]; skipped: { name: string; reason: string }[] };

/** Each report owns its URL keys; switching tabs and browser navigation preserve filters. */
function useReportFilters<T extends Record<string, string>>(prefix: string, defaults: T) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [key, params.get(`${prefix}_${key}`) ?? fallback])) as T;
  const set = (key: keyof T & string, value: string) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (value === defaults[key]) next.delete(`${prefix}_${key}`);
    else next.set(`${prefix}_${key}`, value);
    return next;
  }, { replace: true });
  const clear = () => setParams((previous) => {
    const next = new URLSearchParams(previous);
    for (const key of Object.keys(defaults)) next.delete(`${prefix}_${key}`);
    return next;
  }, { replace: true });
  return { values, set, clear, active: Object.keys(defaults).some((key) => values[key] !== defaults[key]) };
}

function matches(query: string, ...fields: (string | null | undefined)[]) {
  const needle = query.trim().toLocaleLowerCase();
  return fields.some((field) => field?.toLocaleLowerCase().includes(needle));
}

function FilterSummary({ count, noun, clear, active }: { count: number; noun: string; clear: () => void; active: boolean }) {
  return <Group justify="space-between" wrap="wrap">
    <Text size="sm" c="dimmed" role="status">{plural(count, noun, noun === "entry" ? "entries" : `${noun}s`)} shown</Text>
    {active ? <Button variant="subtle" size="xs" onClick={clear}>Clear filters</Button> : null}
  </Group>;
}

/** Downloads exactly the rows the table shows. */
function ExportCsvButton({ filename, header, rows }: { filename: string; header: string[]; rows: CsvCell[][] }) {
  return <Group justify="flex-end">
    <Button variant="default" size="xs" leftSection={<IconDownload size={16} />} onClick={() => downloadCsv(filename, toCsv(header, rows))}>Export to CSV file</Button>
  </Group>;
}

const cents = (value: number) => (value / 100).toFixed(2);

export const trialBalanceCsv = (rows: Tb["rows"], totals: { debit: number; credit: number }) => ({
  header: ["Account", "Debit", "Credit"],
  rows: [
    ...rows.filter((r) => r.debitCents || r.creditCents || r.isHeader).map((r): CsvCell[] => [`${r.code} ${r.name}`, r.debitCents ? cents(r.debitCents) : "", r.creditCents ? cents(r.creditCents) : ""]),
    ["Total (posting accounts)", cents(totals.debit), cents(totals.credit)] as CsvCell[],
  ],
});

export const journalCsv = (entries: JournalEntry[]) => ({
  header: ["Entry", "Date", "Actor", "Type", "Memo", "Account", "Debit", "Credit"],
  rows: entries.flatMap((e) => e.lines.map((l): CsvCell[] => [
    e.number, e.date.slice(0, 10), e.actor,
    (e.reverses ? `Reversal of ${e.reverses.number}: ` : "") + (EVENTS[e.event as EventType]?.label ?? e.event),
    e.memo ?? "", `${l.account.code} ${l.account.name}`,
    l.side === "DEBIT" ? cents(l.amountCents) : "", l.side === "CREDIT" ? cents(l.amountCents) : "",
  ])),
});

export const movementCsv = (rows: InventoryMovement["rows"]) => ({
  header: ["Transaction date", "Type", "Item SKU", "Item name", "Brand", "Category", "Inbound qty", "Outbound qty", "Ending balance"],
  rows: rows.map((r): CsvCell[] => [r.transactionDate.slice(0, 10), r.type, r.sku, r.name, r.brand ?? "", r.category ?? "", r.inboundQty, r.outboundQty, r.endingBalance]),
});

export const bundlesCsv = (rows: BundleReport["rows"]) => ({
  header: ["Bundle SKU", "Bundle name", "Component SKU", "Component name", "Qty per bundle", "On hand", "Average", "Value"],
  rows: rows.flatMap((r): CsvCell[][] => [
    [r.sku, r.name, "", "", "", r.onHand, cents(Math.round(r.averageCents)), cents(r.valueCents)],
    ...r.components.map((c): CsvCell[] => [r.sku, r.name, c.sku, c.name, c.qtyPerBundle, c.onHand, cents(Math.round(c.averageCents)), ""]),
  ]),
});

export const stockValueCsv = (rows: Valuation["rows"]) => ({
  header: ["Item SKU", "Item name", "Brand", "Category", "On hand", "Average", "Value", "Ledger", "Awaiting bill"],
  rows: rows.map((r): CsvCell[] => [r.sku, r.name, r.brand ?? "", r.category ?? "", r.onHand, cents(Math.round(r.averageCents)), cents(r.valueCents), cents(r.glCents), r.held || ""]),
});

const filterStyle = { flex: "1 1 180px", minWidth: 0 };

const REPORT_TABS = {
  books: { label: "Books check", component: BooksCheck },
  tb: { label: "Trial balance", component: TrialBalance },
  journal: { label: "Journal entries", component: Journal },
  held: { label: "Awaiting bill", component: HeldStock },
  toReceive: { label: "To receive", component: ToReceiveReport },
  reorder: { label: "Reorder", component: ReorderReport },
  stock: { label: "Stock value", component: StockValue },
  bundles: { label: "Bundles", component: BundlesReport },
  movement: { label: "Inventory movement", component: InventoryMovementReport },
};

type ReportTab = keyof typeof REPORT_TABS;
const REPORT_CATEGORIES: { value: string; label: string; tabs: ReportTab[] }[] = [
  { value: "accounting", label: "Accounting", tabs: ["books", "tb", "journal"] },
  { value: "purchases", label: "Purchases", tabs: ["held", "toReceive", "reorder"] },
  { value: "inventory", label: "Inventory", tabs: ["stock", "bundles", "movement"] },
];

export function Reports() {
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get("tab");
  const category = REPORT_CATEGORIES.find((c) => c.tabs.some((tab) => tab === requestedTab)) ?? REPORT_CATEGORIES[0]!;
  const tab = category.tabs.find((value) => value === requestedTab) ?? category.tabs[0]!;

  const selectReport = (cat: string, selectedTab: string) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("cat", cat);
      next.set("tab", selectedTab);
      return next;
    });
  };

  return (
    <>
      <PageHeader title="Reports" />
      <Tabs value={category.value} onChange={(value) => {
        const next = REPORT_CATEGORIES.find((group) => group.value === value);
        if (next && next !== category) selectReport(next.value, next.tabs[0]!);
      }}>
        <Tabs.List mb="md" aria-label="Report categories">
          {REPORT_CATEGORIES.map((group) => <Tabs.Tab key={group.value} value={group.value}>{group.label}</Tabs.Tab>)}
        </Tabs.List>
        {REPORT_CATEGORIES.map((group) => (
          <Tabs.Panel key={group.value} value={group.value}>
            {group === category ? (
              <NativeSelect label="Report" value={tab} onChange={(event) => selectReport(group.value, event.currentTarget.value)}
                data={group.tabs.map((value) => ({ value, label: REPORT_TABS[value].label }))} maw={280} mb="md" />
            ) : null}
            {group.tabs.map((value) => {
              const Report = REPORT_TABS[value].component;
              return <div key={value} hidden={value !== tab}><Report /></div>;
            })}
          </Tabs.Panel>
        ))}
      </Tabs>
    </>
  );
}

function BooksCheck() {
  const books = useQuery({ queryKey: ["books"], queryFn: () => get<Books>("/books/check") });
  if (books.error) return <Problem error={books.error} retry={() => books.refetch()} />;
  if (!books.data) return <Loading />;
  const f = books.data.figures;
  const checks = [
    ["Debits equal credits", f.debitsCents === f.creditsCents, `${usd(f.debitsCents)} = ${usd(f.creditsCents)}`],
    ["Inventory on hand equals stock at average cost", f.onHandGlCents === f.onHandPoolCents, `${usd(f.onHandGlCents)} = ${usd(f.onHandPoolCents)}`],
    ["Inventory in transit equals billed stock not yet arrived", f.inboundGlCents === f.inboundOpenCents, `${usd(f.inboundGlCents)} = ${usd(f.inboundOpenCents)}`],
    ["Accounts Payable equals open bills", f.payableGlCents === f.payableOpenCents, `${usd(f.payableGlCents)} = ${usd(f.payableOpenCents)}`],
  ] as const;
  return (
    <Stack>
      <Text c="dimmed">Each line compares two records written by different code, item by item and vendor by vendor. All four agreeing is what lets you trust every other number.</Text>
      {checks.map(([label, ok, detail]) => (
        <Card key={label} withBorder padding="sm">
          <Group wrap="nowrap">
            {ok ? <IconCircleCheck color="var(--ok-fg)" aria-label="Agrees" role="img" /> : <IconAlertTriangle color="var(--warn-fg)" aria-label="Does not agree" role="img" />}
            <div>
              <Text fw={500}>{label}</Text>
              <Text size="sm" fw={600} c={ok ? "var(--ok-fg)" : "var(--warn-fg)"}>
                {ok ? "Agrees" : "Does not agree"}
              </Text>
              <Text size="sm" c="dimmed">
                {detail}
              </Text>
            </div>
          </Group>
        </Card>
      ))}
      {books.data.problems.length ? (
        <Alert color="orange" title="Details">
          {books.data.problems.map((p) => (
            <Text key={p} size="sm">
              {p}
            </Text>
          ))}
        </Alert>
      ) : null}
    </Stack>
  );
}

function TrialBalance() {
  const tb = useQuery({ queryKey: ["tb"], queryFn: () => get<Tb>("/reports/trial-balance") });
  if (tb.error) return <Problem error={tb.error} retry={() => tb.refetch()} />;
  if (!tb.data) return <Loading />;
  const csv = trialBalanceCsv(tb.data.rows, { debit: tb.data.totalDebitCents, credit: tb.data.totalCreditCents });
  return (
    <Stack>
    <ExportCsvButton filename="trial-balance.csv" {...csv} />
    <Table.ScrollContainer minWidth={480}>
      <Table>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Account</Table.Th>
            <Table.Th ta="right">Debit</Table.Th>
            <Table.Th ta="right">Credit</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {tb.data.rows
            .filter((r) => r.debitCents || r.creditCents || r.isHeader)
            .map((r) => (
              <Table.Tr key={r.id} fw={r.isHeader ? 600 : undefined}>
                <Table.Td pl={r.parentId ? 28 : undefined}>
                  {r.code} {r.name}
                </Table.Td>
                <Table.Td ta="right">{r.debitCents ? <Money cents={r.debitCents} /> : ""}</Table.Td>
                <Table.Td ta="right">{r.creditCents ? <Money cents={r.creditCents} /> : ""}</Table.Td>
              </Table.Tr>
            ))}
          <Table.Tr fw={700}>
            <Table.Td>Total (posting accounts)</Table.Td>
            <Table.Td ta="right">
              <Money cents={tb.data.totalDebitCents} />
            </Table.Td>
            <Table.Td ta="right">
              <Money cents={tb.data.totalCreditCents} />
            </Table.Td>
          </Table.Tr>
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
    </Stack>
  );
}

const PAGE = 50;
/** Inventory is one account (1200); its lines say which part they move. */
const INVENTORY_PART: Record<string, string> = { inventoryOnHand: "on hand", inventoryInbound: "in transit", inventoryOutbound: "shipped, not yet invoiced" };

/** The general journal: every entry, newest first, each with its debits and credits. */
function Journal() {
  const filters = useReportFilters("journal", { event: "", q: "", from: "", to: "" });
  const { event, q, from, to } = filters.values;
  const validRange = !from || !to || from <= to;
  const journal = useInfiniteQuery({
    queryKey: ["journal", event, q, from, to],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ take: String(PAGE), skip: String(pageParam) });
      for (const [key, value] of Object.entries({ event, q, from, to })) if (value) params.set(key, value);
      return get<JournalEntry[]>(`/journal?${params}`);
    },
    getNextPageParam: (last, pages) => last.length === PAGE ? pages.length * PAGE : undefined,
    enabled: validRange,
  });
  const entries = journal.data?.pages.flat() ?? [];
  const receipts = useQuery({
    queryKey: ["journal-receipts"],
    queryFn: () => get<{ id: number; poId: number }[]>("/receipts"),
    enabled: entries.some((entry) => entry.sourceType === "RECEIPT"),
  });
  const poByReceipt = new Map((receipts.data ?? []).map((receipt) => [receipt.id, receipt.poId]));
  const sourceUrl = (entry: JournalEntry) => {
    switch (entry.sourceType) {
      case "BILL":
      case "BILL_VOID":
        return `/bills/${entry.sourceId}`;
      case "SALES_RETURN":
        return `/sales/returns/${entry.sourceId}`;
      case "PAYMENT":
        return entry.billId ? `/bills/${entry.billId}` : null;
      case "RECEIPT": {
        const poId = poByReceipt.get(entry.sourceId);
        return poId ? `/orders/${poId}` : null;
      }
      default:
        return null;
    }
  };
  const lines = entries.flatMap((e) => e.lines);
  const total = (side: "DEBIT" | "CREDIT") => lines.filter((l) => l.side === side).reduce((s, l) => s + l.amountCents, 0);
  return (
    <Stack>
      <Group align="flex-end" wrap="wrap">
        <Select
          label="Transaction type"
          placeholder="All transaction types"
          data={Object.entries(EVENTS).map(([value, e]) => ({ value, label: e.label }))}
          value={event || null}
          onChange={(value) => filters.set("event", value ?? "")}
          clearable
          style={filterStyle}
        />
        <TextInput label="Search entries" placeholder="Entry, memo, actor or account" value={q} onChange={(e) => filters.set("q", e.currentTarget.value)} style={filterStyle} />
        <TextInput type="date" label="From (UTC)" value={from} max={to || undefined} onChange={(e) => filters.set("from", e.currentTarget.value)} style={filterStyle} />
        <TextInput type="date" label="To (UTC)" value={to} min={from || undefined} onChange={(e) => filters.set("to", e.currentTarget.value)} style={filterStyle} />
      </Group>
      <FilterSummary count={entries.length} noun="entry" clear={filters.clear} active={filters.active} />
      <ExportCsvButton filename="journal-entries.csv" {...journalCsv(entries)} />
      {!validRange ? (
        <Text c="dimmed">End date must be on or after start date.</Text>
      ) : journal.isError ? (
        <Alert color="orange" title="Could not load journal entries">{journal.error.message}</Alert>
      ) : journal.isLoading ? (
        <Loading />
      ) : entries.length === 0 ? (
        <div className="ruled-empty">{filters.active ? "Nothing matches these filters." : "Nothing is posted yet. Entries appear here as bills, receipts and payments post."}</div>
      ) : (
        <Table.ScrollContainer minWidth={720}>
          <Table withRowBorders={false} verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Entry</Table.Th>
                <Table.Th>Type</Table.Th>
                <Table.Th>Account</Table.Th>
                <Table.Th ta="right">Debit</Table.Th>
                <Table.Th ta="right">Credit</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {entries.flatMap((e) =>
                e.lines.map((l, i) => (
                  <Table.Tr key={l.id} style={i === 0 ? { borderTop: "1px solid var(--line)" } : undefined}>
                    <Table.Td style={{ verticalAlign: "top" }}>
                      {i === 0 ? (
                        <>
                          <Text size="sm" fw={600}>
                            {sourceUrl(e) ? <Link to={sourceUrl(e)!} target="_blank" rel="noopener">{e.number}</Link> : e.number}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {formatDate(e.date)} · {e.actor}
                          </Text>
                        </>
                      ) : null}
                    </Table.Td>
                    <Table.Td style={{ verticalAlign: "top" }}>
                      {i === 0 ? (
                        <>
                          <Text size="sm">{(e.reverses ? `Reversal of ${e.reverses.number}: ` : "") + (EVENTS[e.event as EventType]?.label ?? e.event)}</Text>
                          {e.memo ? (
                            <Text size="xs" c="dimmed">
                              {e.memo}
                            </Text>
                          ) : null}
                        </>
                      ) : null}
                    </Table.Td>
                    <Table.Td pl={l.side === "CREDIT" ? 32 : undefined}>
                      {l.account.code} {l.account.name}
                      {INVENTORY_PART[l.role] ? (
                        <Text span size="xs" c="dimmed">
                          {" "}
                          · {INVENTORY_PART[l.role]}
                        </Text>
                      ) : null}
                    </Table.Td>
                    <Table.Td ta="right">{l.side === "DEBIT" ? <Money cents={l.amountCents} /> : ""}</Table.Td>
                    <Table.Td ta="right">{l.side === "CREDIT" ? <Money cents={l.amountCents} /> : ""}</Table.Td>
                  </Table.Tr>
                )),
              )}
              <Table.Tr fw={700} style={{ borderTop: "1px solid var(--ink)" }}>
                <Table.Td colSpan={3}>Total shown</Table.Td>
                <Table.Td ta="right">
                  <Money cents={total("DEBIT")} />
                </Table.Td>
                <Table.Td ta="right">
                  <Money cents={total("CREDIT")} />
                </Table.Td>
              </Table.Tr>
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {validRange && journal.hasNextPage ? (
        <Button variant="subtle" w="fit-content" onClick={() => void journal.fetchNextPage()} loading={journal.isFetching}>
          Show {PAGE} more
        </Button>
      ) : null}
    </Stack>
  );
}

function InventoryMovementReport() {
  const [defaultRange] = useState(() => {
    const today = new Date();
    const start = new Date(today);
    start.setUTCDate(start.getUTCDate() - 29);
    return { from: start.toISOString().slice(0, 10), to: today.toISOString().slice(0, 10) };
  });
  const filters = useReportFilters("movement", { ...defaultRange, q: "", brand: "", category: "", type: "" });
  const range = { from: filters.values.from, to: filters.values.to };
  const validRange = Boolean(range.from && range.to && range.from <= range.to);
  const movement = useQuery({
    queryKey: ["inventory-movement", range.from, range.to],
    queryFn: () => get<InventoryMovement>(`/reports/inventory-movement?${new URLSearchParams(range)}`),
    enabled: validRange,
  });
  const allRows = movement.data?.rows ?? [];
  // Filter already-computed rows: opening stock and per-item balances stay intact.
  const rows = allRows.filter((row) => matches(filters.values.q, row.sku, row.name)
    && (!filters.values.type || row.type === filters.values.type)
    && (!filters.values.brand || row.brand === filters.values.brand)
    && (!filters.values.category || row.category === filters.values.category));
  const options = (key: "type" | "brand" | "category") => [...new Set([...allRows.map((row) => row[key]), filters.values[key]].filter((value): value is string => Boolean(value)))].sort();
  return (
    <Stack>
      <Group align="flex-end" wrap="wrap">
        <TextInput style={filterStyle} type="date" label="Start date" value={range.from} max={range.to || undefined} onChange={(e) => filters.set("from", e.currentTarget.value)} />
        <TextInput style={filterStyle} type="date" label="End date" value={range.to} min={range.from || undefined} onChange={(e) => filters.set("to", e.currentTarget.value)} />
        <TextInput label="Search items" placeholder="SKU or name" value={filters.values.q} onChange={(e) => filters.set("q", e.currentTarget.value)} style={filterStyle} />
        <Select label="Type" placeholder="All types" data={options("type")} value={filters.values.type || null} onChange={(value) => filters.set("type", value ?? "")} clearable searchable style={filterStyle} />
        <Select label="Brand" placeholder="All brands" data={options("brand")} value={filters.values.brand || null} onChange={(value) => filters.set("brand", value ?? "")} clearable searchable style={filterStyle} />
        <Select label="Category" placeholder="All categories" data={options("category")} value={filters.values.category || null} onChange={(value) => filters.set("category", value ?? "")} clearable searchable style={filterStyle} />
      </Group>
      <FilterSummary count={rows.length} noun="movement" clear={filters.clear} active={filters.active} />
      <ExportCsvButton filename="inventory-movement.csv" {...movementCsv(rows)} />
      <Text size="sm" c="dimmed">On-hand stock across all warehouses, oldest first. Dates use UTC; ending balance is per item after each movement.</Text>
      {!validRange ? (
        <Text c="dimmed">Choose a start and end date, with the end on or after the start.</Text>
      ) : movement.isError ? (
        <Alert color="orange" title="Could not load inventory movements">{movement.error.message}</Alert>
      ) : !movement.data ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Text c="dimmed">{filters.active ? "Nothing matches these filters." : "No inventory movements in this date range."}</Text>
      ) : (
        <Table.ScrollContainer minWidth={900}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Transaction date</Table.Th>
                <Table.Th>Type</Table.Th>
                <Table.Th>Transaction</Table.Th>
                <Table.Th>Item SKU</Table.Th>
                <Table.Th>Item name</Table.Th>
                <Table.Th>Brand</Table.Th>
                <Table.Th>Category</Table.Th>
                <Table.Th ta="right">Inbound qty</Table.Th>
                <Table.Th ta="right">Outbound qty</Table.Th>
                <Table.Th ta="right">Ending balance</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((row) => (
                <Table.Tr key={row.id}>
                  <Table.Td>{row.transactionDate.slice(0, 10)}</Table.Td>
                  <Table.Td>{row.type}</Table.Td>
                  <Table.Td>
                    {row.transactionUrl ? <a href={row.transactionUrl} target="_blank" rel="noopener noreferrer">{row.transaction}</a> : row.transaction}
                  </Table.Td>
                  <Table.Td>{row.sku}</Table.Td>
                  <Table.Td>{row.name}</Table.Td>
                  <Table.Td>{row.brand ?? "—"}</Table.Td>
                  <Table.Td>{row.category ?? "—"}</Table.Td>
                  <Table.Td ta="right">{row.inboundQty}</Table.Td>
                  <Table.Td ta="right">{row.outboundQty}</Table.Td>
                  <Table.Td ta="right">{row.endingBalance}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

function BundlesReport() {
  const filters = useReportFilters("bundles", { q: "", hideZero: "" });
  const v = useQuery({ queryKey: ["bundles-report"], queryFn: () => get<BundleReport>("/reports/bundles") });
  if (v.error) return <Problem error={v.error} retry={() => v.refetch()} />;
  if (!v.data) return <Loading />;
  const rows = v.data.rows.filter((row) => matches(filters.values.q, row.sku, row.name, ...row.components.flatMap((c) => [c.sku, c.name]))
    && (filters.values.hideZero !== "1" || row.onHand !== 0));
  return (
    <Stack>
      <Group align="flex-end" wrap="wrap">
        <TextInput label="Search bundles" placeholder="SKU or name" value={filters.values.q} onChange={(e) => filters.set("q", e.currentTarget.value)} style={filterStyle} />
        <Checkbox label="Hide zero stock" checked={filters.values.hideZero === "1"} onChange={(e) => filters.set("hideZero", e.currentTarget.checked ? "1" : "")} mb="xs" />
      </Group>
      <FilterSummary count={rows.length} noun="bundle" clear={filters.clear} active={filters.active} />
      <ExportCsvButton filename="bundles.csv" {...bundlesCsv(rows)} />
      {rows.length === 0 ? <Text c="dimmed">{filters.active ? "Nothing matches these filters." : "No bundles yet."}</Text> : (
        <Table.ScrollContainer minWidth={620}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Bundle Name</Table.Th>
                <Table.Th>Bundle SKU</Table.Th>
                <Table.Th ta="right">Qty per bundle</Table.Th>
                <Table.Th ta="right">On hand</Table.Th>
                <Table.Th ta="right">Average</Table.Th>
                <Table.Th ta="right">Value</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.flatMap((r) => [
                <Table.Tr key={r.itemId} fw={700}>
                  <Table.Td>{r.name}</Table.Td>
                  <Table.Td>{r.sku}</Table.Td>
                  <Table.Td />
                  <Table.Td ta="right">{r.onHand}</Table.Td>
                  <Table.Td ta="right">{usd(Math.round(r.averageCents))}</Table.Td>
                  <Table.Td ta="right"><Money cents={r.valueCents} /></Table.Td>
                </Table.Tr>,
                ...r.components.map((c) => (
                  <Table.Tr key={`${r.itemId}-${c.itemId}`} c="dimmed">
                    <Table.Td pl="xl">{c.name}</Table.Td>
                    <Table.Td>{c.sku}</Table.Td>
                    <Table.Td ta="right">{c.qtyPerBundle}</Table.Td>
                    <Table.Td ta="right">{c.onHand}</Table.Td>
                    <Table.Td ta="right">{usd(Math.round(c.averageCents))}</Table.Td>
                    <Table.Td />
                  </Table.Tr>
                )),
              ])}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Text size="sm" c="dimmed">A bundle owns no stock: on hand is how many can be made from components now. Its value is already counted in Stock value.</Text>
    </Stack>
  );
}

function StockValue() {
  const filters = useReportFilters("stock", { q: "", hideZero: "" });
  const v = useQuery({ queryKey: ["valuation"], queryFn: () => get<Valuation>("/reports/valuation") });
  if (!v.data) return <Loading />;
  const rows = v.data.rows.filter((row) => matches(filters.values.q, row.sku, row.name)
    && (filters.values.hideZero !== "1" || row.onHand !== 0 || row.held !== 0));
  return (
    <Stack>
      <Group align="flex-end" wrap="wrap">
        <TextInput label="Search items" placeholder="SKU or name" value={filters.values.q} onChange={(e) => filters.set("q", e.currentTarget.value)} style={filterStyle} />
        <Checkbox label="Hide zero stock" checked={filters.values.hideZero === "1"} onChange={(e) => filters.set("hideZero", e.currentTarget.checked ? "1" : "")} mb="xs" />
      </Group>
      <FilterSummary count={rows.length} noun="item" clear={filters.clear} active={filters.active} />
      <ExportCsvButton filename="stock-value.csv" {...stockValueCsv(rows)} />
      {rows.length === 0 ? <Text c="dimmed">{filters.active ? "Nothing matches these filters." : "No stock items yet."}</Text> : (
        <Table.ScrollContainer minWidth={620}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Item</Table.Th>
                <Table.Th>Brand · Category</Table.Th>
                <Table.Th ta="right">On hand</Table.Th>
                <Table.Th ta="right">Average</Table.Th>
                <Table.Th ta="right">Value</Table.Th>
                <Table.Th ta="right">Ledger</Table.Th>
                <Table.Th ta="right">Awaiting bill</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.itemId}>
                  <Table.Td>
                    {r.sku} · {r.name}
                  </Table.Td>
                  <Table.Td>{[r.brand, r.category].filter(Boolean).join(" · ") || "—"}</Table.Td>
                  <Table.Td ta="right">{r.onHand}</Table.Td>
                  <Table.Td ta="right">{usd(Math.round(r.averageCents))}</Table.Td>
                  <Table.Td ta="right">
                    <Money cents={r.valueCents} />
                  </Table.Td>
                  <Table.Td ta="right" c={r.varianceCents ? "var(--warn-fg)" : undefined}>
                    <Money cents={r.glCents} />
                  </Table.Td>
                  <Table.Td ta="right">{r.held || ""}</Table.Td>
                </Table.Tr>
              ))}
              <Table.Tr fw={700}>
                <Table.Td>Total</Table.Td>
                <Table.Td />
                <Table.Td />
                <Table.Td />
                <Table.Td ta="right">
                  <Money cents={rows.reduce((sum, row) => sum + row.valueCents, 0)} />
                </Table.Td>
                <Table.Td ta="right">
                  <Money cents={rows.reduce((sum, row) => sum + row.glCents, 0)} />
                </Table.Td>
                <Table.Td />
              </Table.Tr>
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

function HeldStock() {
  const filters = useReportFilters("held", { q: "" });
  const held = useQuery({ queryKey: ["held"], queryFn: () => get<Held>("/reports/held") });
  if (held.error) return <Problem error={held.error} retry={() => held.refetch()} />;
  if (!held.data) return <Loading />;
  const rows = held.data.filter((row) => matches(filters.values.q, row.poNumber, row.vendor?.name, row.item.sku, row.item.name));
  return (
    <Stack gap="xs">
      <TextInput label="Search awaiting bill" placeholder="PO number, vendor or item" value={filters.values.q} onChange={(e) => filters.set("q", e.currentTarget.value)} />
      <FilterSummary count={rows.length} noun="line" clear={filters.clear} active={filters.active} />
      {rows.length === 0 ? <Text c="dimmed">{filters.active ? "Nothing matches these filters." : "Nothing is waiting for a bill."}</Text> : null}
      <Text c="dimmed">Received at the dock, counted, not yet sellable or valued. Oldest first.</Text>
      {rows.length > 0 ? (
        <DataTable
          label="Stock awaiting a bill"
          rows={rows}
          rowKey={(h) => `${h.poId}-${h.item.sku}-${h.receivedAt}`}
          to={(h) => `/orders/${h.poId}`}
          empty={null}
          columns={[
            { key: "item", label: "Item", primary: true, strong: true, render: (h) => h.item.name },
            { key: "sku", label: "SKU", width: 170, mono: true, render: (h) => h.item.sku },
            { key: "qty", label: "Units", width: 80, align: "right", strong: true, render: (h) => h.qtyHeld },
            { key: "po", label: "Order", width: 120, render: (h) => h.poNumber },
            { key: "vendor", label: "Vendor", width: 170, render: (h) => h.vendor?.name ?? "—" },
            { key: "since", label: "Received", width: 130, render: (h) => formatDate(h.receivedAt) },
            { key: "days", label: "Waiting", width: 100, align: "right", render: (h) => <span className={h.days > 7 ? "warn" : undefined}>{plural(h.days, "day")}</span> },
          ]}
          phone={(h) => ({
            title: `${h.qtyHeld} × ${h.item.name}`,
            meta: `${h.poNumber} · ${h.vendor?.name ?? "vendor not set"} · since ${formatDate(h.receivedAt)}`,
            aside: <span className={h.days > 7 ? "fig fig-warn" : "fig"}>{h.days} <span className="fig-unit">{h.days === 1 ? "day" : "days"}</span></span>,
          })}
        />
      ) : null}
    </Stack>
  );
}

/** Ordered, not yet at the dock. Each order opens Receive with that order picked. */
function ToReceiveReport() {
  const filters = useReportFilters("toReceive", { q: "", warehouse: "" });
  const data = useQuery({ queryKey: ["to-receive"], queryFn: () => get<ToReceive>("/reports/to-receive") });
  if (data.error) return <Problem error={data.error} retry={() => data.refetch()} />;
  if (!data.data) return <Loading />;
  const warehouses = [...new Map(data.data.orders.flatMap((order) => order.warehouse ? [[String(order.warehouse.id), { value: String(order.warehouse.id), label: `${order.warehouse.name} (${order.warehouse.code})` }] as const] : [])).values()];
  if (filters.values.warehouse && !warehouses.some((warehouse) => warehouse.value === filters.values.warehouse)) {
    warehouses.push({ value: filters.values.warehouse, label: "Selected warehouse (no open orders)" });
  }
  const orders = data.data.orders.filter((order) => matches(filters.values.q, order.poNumber, order.vendor?.name, ...order.lines.flatMap((line) => [line.item.sku, line.item.name]))
    && (!filters.values.warehouse || String(order.warehouse?.id) === filters.values.warehouse));
  return (
    <Stack gap="xs">
      <Group align="flex-end" wrap="wrap">
        <TextInput label="Search orders" placeholder="PO number, vendor or item" value={filters.values.q} onChange={(e) => filters.set("q", e.currentTarget.value)} style={filterStyle} />
        <Select label="Warehouse" placeholder="All warehouses" data={warehouses} value={filters.values.warehouse || null} onChange={(value) => filters.set("warehouse", value ?? "")} clearable searchable style={filterStyle} />
      </Group>
      <FilterSummary count={orders.length} noun="order" clear={filters.clear} active={filters.active} />
      {orders.length === 0 ? <Text c="dimmed">{filters.active ? "Nothing matches these filters." : "Everything ordered has arrived."}</Text> : null}
      <Text c="dimmed">
        {plural(orders.reduce((sum, order) => sum + order.units, 0), "unit")} on order, about {usd(orders.reduce((sum, order) => sum + order.valueCents, 0))} at order cost. Oldest order first. Tap one to receive it.
      </Text>
      {orders.length > 0 ? (
        <DataTable
          label="Orders to receive"
          rows={orders}
          rowKey={(o) => o.poId}
          to={(o) => `/receive?po=${o.poId}`}
          empty={null}
          columns={[
            { key: "po", label: "Order", width: 130, primary: true, strong: true, render: (o) => o.poNumber },
            { key: "vendor", label: "Vendor", width: 180, render: (o) => o.vendor?.name ?? "—" },
            { key: "items", label: "Outstanding", render: (o) => o.lines.map((l) => `${l.outstanding} × ${l.item.name}`).join(", ") },
            { key: "wh", label: "Warehouse", width: 150, render: (o) => o.warehouse?.name ?? "—" },
            { key: "billing", label: "Billing", width: 130, render: (o) => (o.billingStatus === "NOT_BILLED" ? "not billed" : o.billingStatus === "BILLED" ? "billed" : o.billingStatus.replace("_", " ").toLowerCase()) },
            { key: "days", label: "Ordered", width: 110, align: "right", render: (o) => <span className={o.days > 14 ? "warn" : undefined}>{o.days} {o.days === 1 ? "day ago" : "days ago"}</span> },
          ]}
          phone={(o) => ({
            title: `${o.poNumber} · ${o.vendor?.name ?? "vendor not set"}`,
            meta: (
              <>
                {o.lines.map((l) => (
                  <div key={l.lineId}>
                    {l.outstanding} × {l.item.name}
                    {l.received ? ` (${l.received} of ${l.ordered} already in)` : ""}
                  </div>
                ))}
                <div>
                  {o.warehouse?.name ?? ""} · {o.billingStatus === "NOT_BILLED" ? "not billed yet" : o.billingStatus === "BILLED" ? "billed, owed to the vendor" : o.billingStatus.replace("_", " ").toLowerCase()}
                </div>
              </>
            ),
            aside: <span className={o.days > 14 ? "fig fig-warn" : "fig"}>{o.days} <span className="fig-unit">{o.days === 1 ? "day ago" : "days ago"}</span></span>,
          })}
        />
      ) : null}
    </Stack>
  );
}

/** Items at or under their reorder minimum. One draft order per default vendor. */
function ReorderReport() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const filters = useReportFilters("reorder", { q: "" });
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const data = useQuery({ queryKey: ["reorder"], queryFn: () => get<ReorderReportData>("/reports/reorder") });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const deliverTo = warehouseId ?? (warehouses.data?.[0] ? String(warehouses.data[0].id) : null);
  if (data.error) return <Problem error={data.error} retry={() => data.refetch()} />;
  if (!data.data) return <Loading />;
  const rows = data.data.rows.filter((row) => matches(filters.values.q, row.item.sku, row.item.name, row.vendor?.name));
  const createOrders = async (selected: ReorderRow[], clear: () => void) => {
    if (!deliverTo || busy) return;
    setBusy(true);
    try {
      const result = await post<ReorderCreated>("/reports/reorder", { itemIds: selected.map((row) => row.item.id), warehouseId: Number(deliverTo) });
      const skipped = result.skipped.filter((row) => row.reason === "no vendor").map((row) => row.name);
      const parts: string[] = [];
      if (result.orders.length) parts.push(`Created ${plural(result.orders.length, "purchase order")}.`);
      if (skipped.length === 1) parts.push(`No vendor set for ${skipped[0]}, so that row was skipped.`);
      else if (skipped.length > 1) parts.push(`No vendor set for ${skipped.join(", ")}, so those rows were skipped.`);
      if (parts.length) toastOk(parts.join(" "));
      else toastOk("Nothing to order.");
      clear();
      await queryClient.invalidateQueries({ queryKey: ["reorder"] });
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
      if (result.orders.length) navigate("/orders");
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap="xs">
      <Group align="flex-end" wrap="wrap">
        <TextInput label="Search items" placeholder="Name, SKU or vendor" value={filters.values.q} onChange={(e) => filters.set("q", e.currentTarget.value)} style={filterStyle} />
        {warehouses.data && warehouses.data.length > 1 ? (
          <Select label="Deliver to" data={warehouses.data.map((warehouse) => ({ value: String(warehouse.id), label: warehouse.name }))} value={deliverTo} onChange={setWarehouseId} style={filterStyle} />
        ) : null}
      </Group>
      <FilterSummary count={rows.length} noun="item" clear={filters.clear} active={filters.active} />
      {rows.length === 0 ? <Text c="dimmed">{filters.active ? "Nothing matches these filters." : "Nothing is at or under its reorder minimum."}</Text> : null}
      <Text c="dimmed">On hand plus units still to receive. The suggested quantity is the reorder quantity, or the shortfall if that is larger, at the item's last cost.</Text>
      {rows.length > 0 ? (
        <DataTable
          label="Items to reorder"
          rows={rows}
          rowKey={(row) => row.item.id}
          empty={null}
          columns={[
            { key: "item", label: "Item", primary: true, strong: true, render: (row) => row.item.name },
            { key: "sku", label: "SKU", width: 150, mono: true, render: (row) => row.item.sku },
            { key: "onHand", label: "On hand", width: 90, align: "right", render: (row) => row.onHand },
            { key: "onOrder", label: "On order", width: 90, align: "right", render: (row) => row.onOrder },
            { key: "minimum", label: "Minimum", width: 100, align: "right", render: (row) => row.reorderPoint },
            { key: "reorderQty", label: "Reorder qty", width: 110, align: "right", render: (row) => row.reorderQty ?? "—" },
            { key: "suggested", label: "Suggested", width: 110, align: "right", strong: true, render: (row) => row.suggestedQty },
            { key: "vendor", label: "Vendor", width: 180, render: (row) => row.vendor?.name ?? "—" },
          ]}
          phone={(row) => ({
            title: row.item.name,
            meta: `${row.item.sku} · on hand ${row.onHand} · on order ${row.onOrder} · suggest ${row.suggestedQty}`,
            aside: row.vendor?.name ?? "No vendor",
          })}
          selectable={{
            filename: "reorder.csv",
            actions: (selected, clear) => (
              <Button size="compact-md" loading={busy} disabled={!deliverTo} onClick={() => createOrders(selected, clear)}>Create purchase orders</Button>
            ),
          }}
        />
      ) : null}
    </Stack>
  );
}
