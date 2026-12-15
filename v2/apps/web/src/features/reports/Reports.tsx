import { EVENTS, OVERVIEW_PERIODS, type EventType, type OverviewPeriod } from "@pi/domain";
import { Button, Checkbox, Group, NumberInput, Select, SimpleGrid, Stack, Text, TextInput, Title } from "@mantine/core";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconAlertTriangle, IconCircleCheck, IconDownload } from "@tabler/icons-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BinGroups } from "../../components/BinGroups";
import { AlertBanner, Card, KpiCard } from "../../components/Card";
import { DataTable, type Column } from "../../components/DataTable";
import { ListToolbar, matchesListSearch as matches } from "../../components/ListToolbar";
import { PageTabs } from "../../components/PageTabs";
import { PeriodSelect } from "../../components/PeriodSelect";
import { Ruled, RuledRow } from "../../components/Ruled";
import { SegmentBar, type Segment } from "../../components/SegmentBar";
import { StatusPill } from "../../components/StatusPill";
import { formatDate, Loading, Money, PageHeader, plural, Problem, toastErr, toastOk, usd } from "../../components/ui";
import { get, post } from "../../lib/api";
import { BIN_GROUPS, BIN_LABELS, binAmounts, binsListed } from "../../lib/bins";
import { downloadCsv, toCsv, type CsvCell } from "../../lib/csv";
import { usePhone } from "../../lib/phone";
import type { JournalEntry, Warehouse } from "../../lib/types";
import { Margin } from "./Margin";
import "./reports.css";

type Books = { sound: boolean; problems: string[]; figures: Record<string, number> };
type Tb = {
  rows: { id: number; code: string; name: string; isHeader: boolean; parentId: number | null; debitCents: number; creditCents: number }[];
  totalDebitCents: number;
  totalCreditCents: number;
};
type Valuation = {
  rows: {
    itemId: number;
    sku: string;
    name: string;
    brand?: string | null;
    category?: string | null;
    onHand: number;
    held: number;
    valueCents: number;
    averageCents: number;
    glCents: number;
    varianceCents: number;
  }[];
  totalValueCents: number;
  totalGlCents: number;
};
type BundleReport = {
  rows: {
    itemId: number;
    sku: string;
    name: string;
    onHand: number;
    averageCents: number;
    valueCents: number;
    components: { itemId: number; sku: string; name: string; qtyPerBundle: number; onHand: number; averageCents: number }[];
  }[];
};
type ToReceive = {
  orders: {
    poId: number;
    poNumber: string;
    billingStatus: string;
    vendor: { id?: number; name: string } | null;
    warehouse: { id: number; code: string; name: string } | null;
    days: number;
    units: number;
    valueCents: number;
    lines: { lineId: number; item: { name: string; sku: string }; ordered: number; received: number; outstanding: number; billed: boolean }[];
  }[];
  totalUnits: number;
  totalValueCents: number;
};
type ToShip = {
  orders: {
    soId: number;
    soNumber: string;
    invoicingStatus: string;
    customer: { id?: number; name: string } | null;
    warehouse: { id: number; code: string; name: string } | null;
    days: number;
    units: number;
    valueCents: number;
    lines: { lineId: number; item: { name: string; sku: string }; ordered: number; shipped: number; outstanding: number }[];
  }[];
  totalUnits: number;
  totalValueCents: number;
};
type Held = {
  poId: number;
  poNumber: string;
  vendor: { id?: number; name: string } | null;
  item: { name: string; sku: string };
  qtyHeld: number;
  estimateCents: number;
  receivedAt: string;
  days: number;
}[];
type InventoryMovement = {
  rows: {
    id: number;
    itemId: number;
    transactionDate: string;
    type: string;
    transaction: string;
    transactionUrl: string | null;
    sku: string;
    name: string;
    brand: string | null;
    category: string | null;
    inboundQty: number;
    outboundQty: number;
    endingBalance: number;
  }[];
};
type ReorderRow = {
  item: { id: number; sku: string; name: string; lastCostCents: number };
  onHand: number;
  onOrder: number;
  awaitingBill: number;
  reorderPoint: number;
  reorderQty: number | null;
  suggestedQty: number;
  vendor: { id: number; name: string } | null;
};
type ReorderReportData = { rows: ReorderRow[] };
type ReorderCreated = { orders: { id: number; number: string }[]; skipped: { itemId: number; name: string; reason: string }[] };

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function periodDates(period: OverviewPeriod, now = Date.now()): { from: string; to: string } {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const to = isoDay(today);
  if (period === "7d") return { from: isoDay(today - 6 * DAY_MS), to };
  if (period === "30d") return { from: isoDay(today - 29 * DAY_MS), to };
  const date = new Date(today);
  const months = period === "month" ? 1 : 3;
  const startMonth = Math.floor(date.getUTCMonth() / months) * months;
  return { from: isoDay(Date.UTC(date.getUTCFullYear(), startMonth, 1)), to };
}

function matchingPeriod(from: string, to: string, now = Date.now()): OverviewPeriod | null {
  for (const period of OVERVIEW_PERIODS) {
    const range = periodDates(period, now);
    if (range.from === from && range.to === to) return period;
  }
  return null;
}

/** Each report owns its URL keys; switching tabs and browser navigation preserve filters. */
function useReportFilters<T extends Record<string, string>>(prefix: string, defaults: T) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [key, params.get(`${prefix}_${key}`) ?? fallback])) as T;
  const setMany = (patch: Partial<T>) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined) continue;
          if (value === defaults[key]) next.delete(`${prefix}_${key}`);
          else next.set(`${prefix}_${key}`, value);
        }
        return next;
      },
      { replace: true },
    );
  const set = (key: keyof T & string, value: string) => setMany({ [key]: value } as Partial<T>);
  const clear = () =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const key of Object.keys(defaults)) next.delete(`${prefix}_${key}`);
        return next;
      },
      { replace: true },
    );
  return { values, set, setMany, clear, active: Object.keys(defaults).some((key) => values[key] !== defaults[key]) };
}

/** Downloads exactly the rows the table shows. */
function ExportCsvButton({ filename, header, rows }: { filename: string; header: string[]; rows: CsvCell[][] }) {
  return (
    <Button
      variant="default"
      size="compact-md"
      style={{ flex: "none", whiteSpace: "nowrap" }}
      leftSection={<IconDownload size={16} aria-hidden="true" />}
      onClick={() => downloadCsv(filename, toCsv(header, rows))}
    >
      Export to CSV file
    </Button>
  );
}

function ReportSection({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Stack gap="sm">
      <Group justify="space-between" align="flex-end" gap="sm" wrap="wrap">
        <div style={{ minWidth: 0 }}>
          <Title order={2} size="md" fw={600}>{title}</Title>
          {subtitle ? <Text size="sm" c="dimmed">{subtitle}</Text> : null}
        </div>
        {action}
      </Group>
      {children}
    </Stack>
  );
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
  rows: entries.flatMap((e) =>
    e.lines.map((l): CsvCell[] => [
      e.number,
      e.date.slice(0, 10),
      e.actor,
      (e.reverses ? `Reversal of ${e.reverses.number}: ` : "") + (EVENTS[e.event as EventType]?.label ?? e.event),
      e.memo ?? "",
      `${l.account.code} ${l.account.name}`,
      l.side === "DEBIT" ? cents(l.amountCents) : "",
      l.side === "CREDIT" ? cents(l.amountCents) : "",
    ]),
  ),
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

const BIN_CSV_HEADER = BIN_GROUPS.flatMap((group) => group.bins.flatMap((kind) => [`${group.label} · ${BIN_LABELS[kind]} qty`, `${group.label} · ${BIN_LABELS[kind]} value`]));

function binCsvCells(row: object): CsvCell[] {
  const amounts = binAmounts(row);
  return BIN_GROUPS.flatMap((group) => group.bins.flatMap((kind) => {
    const amount = amounts[kind];
    return [amount.qty, amount.valueCents != null ? cents(amount.valueCents) : ""];
  }));
}

export const stockValueCsv = (rows: Valuation["rows"]) => {
  // Keep the original header when no row has a bin qty or value. The export test asserts that exact line.
  const withBins = rows.some((row) => binsListed(row));
  return {
    header: ["Item SKU", "Item name", "Brand", "Category", "On hand", "Average", "Value", "Ledger", "Awaiting bill", ...(withBins ? BIN_CSV_HEADER : [])],
    rows: rows.map((r): CsvCell[] => [r.sku, r.name, r.brand ?? "", r.category ?? "", r.onHand, cents(Math.round(r.averageCents)), cents(r.valueCents), cents(r.glCents), r.held || "", ...(withBins ? binCsvCells(r) : [])]),
  };
};

const REPORT_TABS = {
  books: { label: "Books check", description: "Compare ledger totals against stock and payables records.", component: BooksCheck },
  tb: { label: "Trial balance", description: "Net debit and credit balances across all active accounts.", component: TrialBalance },
  journal: { label: "Journal entries", description: "Every posted transaction with its debit and credit lines.", component: Journal },
  held: { label: "Awaiting bill", description: "Stock counted at the dock waiting for its vendor bill.", component: HeldStock },
  toReceive: { label: "To receive", description: "Open purchase orders with units not yet delivered.", component: ToReceiveReport },
  toShip: { label: "To ship", description: "Open sales orders with units not yet shipped.", component: ToShipReport },
  reorder: { label: "Reorder", description: "Items at or below minimum stock levels.", component: ReorderReport },
  stock: { label: "Stock value", description: "Owned stock valuation compared with inventory ledger postings.", component: StockValue },
  margin: { label: "Margin", description: "Compare item prices, margins, and costs.", component: Margin },
  bundles: { label: "Bundles", description: "Available bundle builds and component average costs.", component: BundlesReport },
  movement: { label: "Inventory movement", description: "Chronological on-hand stock changes across warehouses.", component: InventoryMovementReport },
};

type ReportTab = keyof typeof REPORT_TABS;
const REPORT_CATEGORIES: { value: string; label: string; tabs: ReportTab[] }[] = [
  { value: "accounting", label: "Accounting", tabs: ["books", "tb", "journal"] },
  { value: "purchases", label: "Purchases", tabs: ["held", "toReceive", "toShip", "reorder"] },
  { value: "inventory", label: "Inventory", tabs: ["stock", "margin", "bundles", "movement"] },
];

const REPORT_PILLS = REPORT_CATEGORIES.flatMap((group) =>
  group.tabs.map((value, index) => ({ value, label: REPORT_TABS[value].label, groupStart: index === 0 })),
);

export function Reports() {
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get("tab");
  const category = REPORT_CATEGORIES.find((c) => c.tabs.some((tab) => tab === requestedTab)) ?? REPORT_CATEGORIES[0]!;
  const tab = category.tabs.find((value) => value === requestedTab) ?? category.tabs[0]!;
  const ActiveReport = REPORT_TABS[tab].component;

  const selectReport = (cat: string, selectedTab: string) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("cat", cat);
      next.set("tab", selectedTab);
      return next;
    });
  };

  return (
    <div className="pi-pilot">
      <PageHeader title="Reports" subtitle="Accounting, purchasing, and inventory reports." />
      <Stack gap="md">
        {/* One pill row for every report, grouped Accounting | Purchases | Inventory, like the Stock views. */}
        <Stack gap="xs">
            <PageTabs
              tabs={REPORT_PILLS}
              value={tab}
              label="Reports"
              onChange={(value) => {
                const group = REPORT_CATEGORIES.find((c) => c.tabs.some((t) => t === value));
                if (group) selectReport(group.value, value);
              }}
            />
            <Text size="sm" c="dimmed">{REPORT_TABS[tab].description}</Text>
        </Stack>
        <div key={tab} className="tab-fade">
          <ActiveReport />
        </div>
      </Stack>
    </div>
  );
}

function BooksCheck() {
  const books = useQuery({ queryKey: ["books"], queryFn: () => get<Books>("/books/check") });
  if (books.error) return <Problem error={books.error} retry={() => books.refetch()} />;
  if (!books.data) return <Loading />;
  const f = books.data.figures;
  const checks = [
    ["Debits equal credits", "General ledger balance", f.debitsCents === f.creditsCents, `${usd(f.debitsCents)} = ${usd(f.creditsCents)}`],
    ["Inventory on hand equals stock at average cost", "On-hand GL vs cost pools", f.onHandGlCents === f.onHandPoolCents, `${usd(f.onHandGlCents)} = ${usd(f.onHandPoolCents)}`],
    ["Inventory in transit equals billed stock not yet arrived", "Inbound GL vs open PO lines", f.inboundGlCents === f.inboundOpenCents, `${usd(f.inboundGlCents)} = ${usd(f.inboundOpenCents)}`],
    ["Accounts Payable equals open bills", "Payable GL vs vendor bills", f.payableGlCents === f.payableOpenCents, `${usd(f.payableGlCents)} = ${usd(f.payableOpenCents)}`],
  ] as const;
  const passing = checks.filter(([, , ok]) => ok).length;
  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Checks agreeing" value={`${passing} of ${checks.length}`} tone={passing < checks.length ? "warn" : undefined} />
        <KpiCard label="Stock on hand" value={usd(f.onHandPoolCents)} to="/reports?tab=stock" />
        <KpiCard label="Accounts Payable" value={usd(f.payableOpenCents)} to="/bills?tab=unpaid" />
      </div>
      {books.data.problems.length ? (
        <>
          <AlertBanner tone="warn" action={<Link className="pi-card-link" to="/reports?tab=journal">View journal</Link>}>
            {books.data.problems.length === 1 ? books.data.problems[0] : `${books.data.problems.length} reconciliation issues need attention`}
          </AlertBanner>
          {books.data.problems.length > 1 ? (
            <Card title="Details">
              <Ruled label="Reconciliation problems">
                {books.data.problems.map((problem) => (
                  <RuledRow key={problem} title={problem} />
                ))}
              </Ruled>
            </Card>
          ) : null}
        </>
      ) : null}
      <Text size="sm" c="dimmed">
        Each check compares two records written by different code, item by item and vendor by vendor. All four agreeing is what lets you trust every other number.
      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        {checks.map(([label, subtitle, ok, detail]) => (
          <Card
            key={label}
            title={label}
            subtitle={subtitle}
            icon={ok ? <IconCircleCheck size={18} aria-hidden="true" /> : <IconAlertTriangle size={18} aria-hidden="true" />}
            tone={ok ? "ok" : "warn"}
            action={<StatusPill status={ok ? "POSTED" : "OVERDUE"} label={ok ? "Agrees" : "Does not agree"} />}
          >
            <Text fw={600} size="lg" c={ok ? undefined : "var(--warn-fg)"} style={{ fontVariantNumeric: "tabular-nums" }}>
              {detail}
            </Text>
          </Card>
        ))}
      </SimpleGrid>
    </Stack>
  );
}

function TrialBalance() {
  const tb = useQuery({ queryKey: ["tb"], queryFn: () => get<Tb>("/reports/trial-balance") });
  if (tb.error) return <Problem error={tb.error} retry={() => tb.refetch()} />;
  if (!tb.data) return <Loading />;
  const visibleRows = tb.data.rows.filter((r) => r.debitCents || r.creditCents || r.isHeader);
  const diffCents = Math.abs(tb.data.totalDebitCents - tb.data.totalCreditCents);
  const csv = trialBalanceCsv(tb.data.rows, { debit: tb.data.totalDebitCents, credit: tb.data.totalCreditCents });
  const postingCount = visibleRows.filter((r) => !r.isHeader).length;

  const groups: { key: string; title: string; rows: Tb["rows"] }[] = [];
  for (const row of visibleRows) {
    if (row.isHeader) {
      groups.push({ key: String(row.id), title: `${row.code} ${row.name}`, rows: [] });
    } else {
      if (groups.length === 0) groups.push({ key: "accounts", title: "Accounts", rows: [] });
      groups[groups.length - 1]!.rows.push(row);
    }
  }

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Total debits" value={usd(tb.data.totalDebitCents)} />
        <KpiCard label="Total credits" value={usd(tb.data.totalCreditCents)} />
        <KpiCard label="Difference" value={usd(diffCents)} tone={diffCents !== 0 ? "warn" : undefined} />
      </div>
      {diffCents !== 0 ? (
        <AlertBanner tone="warn" action={<Link className="pi-card-link" to="/reports?tab=books">Books check</Link>}>
          Trial balance is out of balance by {usd(diffCents)}
        </AlertBanner>
      ) : null}
      <ReportSection title="Trial balance" subtitle={`${plural(postingCount, "posting account")} with activity`} action={<ExportCsvButton filename="trial-balance.csv" {...csv} />}>
        <div className="report-wide">
          <div className="data-table-scroll" data-variant="card">
            <table className="data-table" style={{ minWidth: 520 }}>
              <caption className="visually-hidden">Trial balance</caption>
              <colgroup>
                <col />
                <col style={{ width: 150 }} />
                <col style={{ width: 150 }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col" className="num">
                    Debit
                  </th>
                  <th scope="col" className="num">
                    Credit
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => (
                  <tr key={r.id}>
                    <td className={r.isHeader ? "strong" : undefined} style={{ paddingLeft: r.parentId ? "var(--space-6)" : undefined }}>
                      {r.code} {r.name}
                    </td>
                    <td className={`num${r.isHeader ? " strong" : ""}`}>{r.debitCents ? <Money cents={r.debitCents} /> : ""}</td>
                    <td className={`num${r.isHeader ? " strong" : ""}`}>{r.creditCents ? <Money cents={r.creditCents} /> : ""}</td>
                  </tr>
                ))}
                <tr>
                  <td className="strong">Total (posting accounts)</td>
                  <td className="num strong">
                    <Money cents={tb.data.totalDebitCents} />
                  </td>
                  <td className="num strong">
                    <Money cents={tb.data.totalCreditCents} />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div className="report-narrow">
          <div className="phone-inset-groups" role="group" aria-label="Trial balance">
            {groups.map((group) => (
              <section key={group.key} className="phone-inset">
                <Text fw={600} className="phone-group-title">
                  {group.title}
                </Text>
                <Ruled label={group.title} empty="No activity in child accounts.">
                  {group.rows.map((r) => (
                    <RuledRow
                      key={r.id}
                      title={`${r.code} ${r.name}`}
                      aside={
                        r.debitCents ? (
                          <>
                            <Money cents={r.debitCents} strong />
                            <StatusPill status="OPEN" label="Debit" />
                          </>
                        ) : r.creditCents ? (
                          <>
                            <Money cents={r.creditCents} strong />
                            <StatusPill status="POSTED" label="Credit" />
                          </>
                        ) : (
                          "—"
                        )
                      }
                    />
                  ))}
                </Ruled>
              </section>
            ))}
            <section className="phone-inset">
              <Ruled label="Trial balance totals">
                <RuledRow title="Total debits (posting accounts)" aside={<Money cents={tb.data.totalDebitCents} strong />} />
                <RuledRow title="Total credits (posting accounts)" aside={<Money cents={tb.data.totalCreditCents} strong />} />
              </Ruled>
            </section>
          </div>
        </div>
      </ReportSection>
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
    getNextPageParam: (last, pages) => (last.length === PAGE ? pages.length * PAGE : undefined),
    enabled: validRange,
  });
  const entries = journal.data?.pages.flat() ?? [];
  // The API names each entry's source document (#72).
  const sourceUrl = (entry: JournalEntry) => entry.sourceUrl ?? null;
  const lines = entries.flatMap((e) => e.lines);
  const total = (side: "DEBIT" | "CREDIT") => lines.filter((l) => l.side === side).reduce((s, l) => s + l.amountCents, 0);
  const entryLabel = (e: JournalEntry) => (e.reverses ? `Reversal of ${e.reverses.number}: ` : "") + (EVENTS[e.event as EventType]?.label ?? e.event);

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Entries shown" value={entries.length} />
        <KpiCard label="Debits shown" value={usd(total("DEBIT"))} />
        <KpiCard label="Credits shown" value={usd(total("CREDIT"))} />
      </div>
      <ListToolbar
        label="Filter journal entries"
        search={{ label: "Search entries", placeholder: "Entry, memo, actor or account", value: q, onChange: (value) => filters.set("q", value) }}
        count={{ shown: entries.length, noun: "entry", plural: "entries" }}
        filterCount={[event, from, to].filter(Boolean).length}
        clear={filters.active ? filters.clear : undefined}
        filters={(
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <Select
              label="Transaction type"
              placeholder="All transaction types"
              data={Object.entries(EVENTS).map(([value, event]) => ({ value, label: event.label }))}
              value={event || null}
              onChange={(value) => filters.set("event", value ?? "")}
              clearable
            />
            <TextInput type="date" label="From (UTC)" value={from} max={to || undefined} onChange={(e) => filters.set("from", e.currentTarget.value)} />
            <TextInput type="date" label="To (UTC)" value={to} min={from || undefined} onChange={(e) => filters.set("to", e.currentTarget.value)} />
          </SimpleGrid>
        )}
      />
      {!validRange ? (
        <AlertBanner
          tone="warn"
          action={
            <Button size="compact-md" variant="default" onClick={filters.clear}>
              Reset dates
            </Button>
          }
        >
          End date must be on or after start date.
        </AlertBanner>
      ) : journal.isError ? (
        <AlertBanner
          tone="error"
          action={
            <Button size="compact-md" variant="default" onClick={() => void journal.refetch()}>
              Try again
            </Button>
          }
        >
          Could not load journal entries: {journal.error.message}
        </AlertBanner>
      ) : journal.isLoading ? (
        <Loading />
      ) : (
        <ReportSection title="Journal entries" subtitle="Newest first, with debit and credit lines." action={<ExportCsvButton filename="journal-entries.csv" {...journalCsv(entries)} />}>
          {entries.length === 0 ? (
            <Ruled label="Journal entries" empty={filters.active ? "Nothing matches these filters." : "Nothing is posted yet. Entries appear here as bills, receipts and payments post."} />
          ) : (
            <>
              <div className="report-wide">
                <div className="data-table-scroll" data-variant="card">
                  <table className="data-table" style={{ minWidth: 740 }}>
                    <caption className="visually-hidden">Journal entries</caption>
                    <colgroup>
                      <col style={{ width: 170 }} />
                      <col style={{ width: 220 }} />
                      <col />
                      <col style={{ width: 130 }} />
                      <col style={{ width: 130 }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">Entry</th>
                        <th scope="col">Type</th>
                        <th scope="col">Account</th>
                        <th scope="col" className="num">
                          Debit
                        </th>
                        <th scope="col" className="num">
                          Credit
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {entries.flatMap((e) =>
                        e.lines.map((l, i) => (
                          <tr key={l.id} style={i === 0 ? { borderTop: "1px solid var(--surface-border)" } : undefined}>
                            <td style={{ verticalAlign: "top", whiteSpace: "normal", height: "auto", paddingBlock: "var(--space-2)" }}>
                              {i === 0 ? (
                                <>
                                  <Text size="sm" fw={600}>
                                    {sourceUrl(e) ? (
                                      <Link className="row-link" to={sourceUrl(e)!} target="_blank" rel="noopener">
                                        {e.number}
                                      </Link>
                                    ) : (
                                      e.number
                                    )}
                                  </Text>
                                  <Text size="xs" c="dimmed">
                                    {formatDate(e.date)} · {e.actor}
                                  </Text>
                                </>
                              ) : null}
                            </td>
                            <td style={{ verticalAlign: "top", whiteSpace: "normal", height: "auto", paddingBlock: "var(--space-2)" }}>
                              {i === 0 ? (
                                <>
                                  <Text size="sm">{entryLabel(e)}</Text>
                                  {e.memo ? (
                                    <Text size="xs" c="dimmed">
                                      {e.memo}
                                    </Text>
                                  ) : null}
                                </>
                              ) : null}
                            </td>
                            <td style={{ paddingLeft: l.side === "CREDIT" ? "var(--space-6)" : undefined, whiteSpace: "normal", height: "auto", paddingBlock: "var(--space-2)" }}>
                              {l.account.code} {l.account.name}
                              {INVENTORY_PART[l.role] ? (
                                <Text span size="xs" c="dimmed">
                                  {" "}
                                  · {INVENTORY_PART[l.role]}
                                </Text>
                              ) : null}
                            </td>
                            <td className="num">{l.side === "DEBIT" ? <Money cents={l.amountCents} /> : ""}</td>
                            <td className="num">{l.side === "CREDIT" ? <Money cents={l.amountCents} /> : ""}</td>
                          </tr>
                        )),
                      )}
                      <tr style={{ borderTop: "1px solid var(--ink)" }}>
                        <td colSpan={3} className="strong">
                          Total shown
                        </td>
                        <td className="num strong">
                          <Money cents={total("DEBIT")} />
                        </td>
                        <td className="num strong">
                          <Money cents={total("CREDIT")} />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="report-narrow">
                <div className="phone-inset-groups" role="group" aria-label="Journal entries">
                  {entries.map((e) => {
                    const url = sourceUrl(e);
                    return (
                      <section key={e.id} className="phone-inset">
                        <Group justify="space-between" align="flex-start" gap="xs" className="phone-group-title">
                          <div>
                            <Text fw={600} size="sm">
                              {url ? (
                                <Link className="row-link" to={url}>
                                  {e.number}
                                </Link>
                              ) : (
                                e.number
                              )}{" "}
                              · {entryLabel(e)}
                            </Text>
                            <Text size="xs" c="dimmed">
                              {formatDate(e.date)} · {e.actor}
                              {e.memo ? ` · ${e.memo}` : ""}
                            </Text>
                          </div>
                        </Group>
                        <Ruled label={`${e.number} lines`}>
                          {e.lines.map((l) => (
                            <RuledRow
                              key={l.id}
                              title={`${l.account.code} ${l.account.name}`}
                              meta={INVENTORY_PART[l.role]}
                              aside={
                                <>
                                  <Money cents={l.amountCents} strong />
                                  <StatusPill status={l.side === "DEBIT" ? "OPEN" : "POSTED"} label={l.side === "DEBIT" ? "Debit" : "Credit"} />
                                </>
                              }
                            />
                          ))}
                        </Ruled>
                      </section>
                    );
                  })}
                  <section className="phone-inset">
                    <Ruled label="Journal totals">
                      <RuledRow title="Total shown (Debits)" aside={<Money cents={total("DEBIT")} strong />} />
                      <RuledRow title="Total shown (Credits)" aside={<Money cents={total("CREDIT")} strong />} />
                    </Ruled>
                  </section>
                </div>
              </div>
            </>
          )}
          {journal.hasNextPage ? (
            <Group mt="xs">
              <Button variant="default" onClick={() => void journal.fetchNextPage()} loading={journal.isFetching}>
                Show {PAGE} more
              </Button>
            </Group>
          ) : null}
        </ReportSection>
      )}
    </Stack>
  );
}

function InventoryMovementReport() {
  const [defaultRange] = useState(() => periodDates("30d"));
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
  const rows = allRows.filter(
    (row) =>
      matches(filters.values.q, row.sku, row.name) &&
      (!filters.values.type || row.type === filters.values.type) &&
      (!filters.values.brand || row.brand === filters.values.brand) &&
      (!filters.values.category || row.category === filters.values.category),
  );
  const options = (key: "type" | "brand" | "category") =>
    [...new Set([...allRows.map((row) => row[key]), filters.values[key]].filter((value): value is string => Boolean(value)))].sort();

  const totalIn = rows.reduce((sum, r) => sum + r.inboundQty, 0);
  const totalOut = rows.reduce((sum, r) => sum + r.outboundQty, 0);
  const matchedPeriod = matchingPeriod(range.from, range.to);
  const phoneGroups = new Map<string, { label: string; rows: InventoryMovement["rows"] }>();
  for (const row of rows) {
    const key = row.sku || String(row.itemId);
    const group = phoneGroups.get(key);
    if (group) group.rows.push(row);
    else phoneGroups.set(key, { label: row.sku ? `${row.sku} · ${row.name}` : row.name, rows: [row] });
  }

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Movements" value={rows.length} />
        <KpiCard label="Inbound units" value={totalIn} />
        <KpiCard label="Outbound units" value={totalOut} />
      </div>
      {rows.length > 0 ? (
        <Card title="Movement flow" subtitle={`${formatDate(range.from)} – ${formatDate(range.to)}`}>
          <SegmentBar
            label={`${plural(totalIn + totalOut, "unit")} moved`}
            segments={[
              { label: "Inbound", value: totalIn, tone: "lime" },
              { label: "Outbound", value: totalOut, tone: "orange" },
            ]}
          />
        </Card>
      ) : null}
      <ListToolbar
        label="Filter inventory movements"
        search={{ label: "Search items", placeholder: "SKU or name", value: filters.values.q, onChange: (value) => filters.set("q", value) }}
        count={{ shown: rows.length, total: movement.data?.rows.length, noun: "movement" }}
        filterCount={[filters.values.type, filters.values.brand, filters.values.category].filter(Boolean).length + Number(range.from !== defaultRange.from || range.to !== defaultRange.to)}
        clear={filters.active ? filters.clear : undefined}
        filters={(
          <Stack gap="xs">
            <Group justify="space-between" align="flex-end" gap="sm" wrap="wrap">
              <Group gap="sm" align="flex-end" wrap="wrap">
                <TextInput type="date" label="Start date" value={range.from} max={range.to || undefined} onChange={(e) => filters.set("from", e.currentTarget.value)} />
                <TextInput type="date" label="End date" value={range.to} min={range.from || undefined} onChange={(e) => filters.set("to", e.currentTarget.value)} />
              </Group>
              <PeriodSelect value={matchedPeriod ?? "30d"} onChange={(period) => filters.setMany(periodDates(period))} />
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <Select label="Type" placeholder="All types" data={options("type")} value={filters.values.type || null} onChange={(value) => filters.set("type", value ?? "")} clearable searchable />
              <Select label="Brand" placeholder="All brands" data={options("brand")} value={filters.values.brand || null} onChange={(value) => filters.set("brand", value ?? "")} clearable searchable />
              <Select label="Category" placeholder="All categories" data={options("category")} value={filters.values.category || null} onChange={(value) => filters.set("category", value ?? "")} clearable searchable />
            </SimpleGrid>
          </Stack>
        )}
      />
      {!validRange ? (
        <AlertBanner
          tone="warn"
          action={
            <Button size="compact-md" variant="default" onClick={filters.clear}>
              Reset dates
            </Button>
          }
        >
          Choose a start and end date, with the end on or after the start.
        </AlertBanner>
      ) : movement.isError ? (
        <AlertBanner
          tone="error"
          action={
            <Button size="compact-md" variant="default" onClick={() => void movement.refetch()}>
              Try again
            </Button>
          }
        >
          Could not load inventory movements: {movement.error.message}
        </AlertBanner>
      ) : !movement.data ? (
        <Loading />
      ) : (
        <ReportSection
          title="Inventory movement"
          subtitle="On-hand stock across all warehouses, oldest first. Dates use UTC; ending balance is per item after each movement."
          action={<ExportCsvButton filename="inventory-movement.csv" {...movementCsv(rows)} />}
        >
          {rows.length === 0 ? (
            <Ruled label="Inventory movement" empty={filters.active ? "Nothing matches these filters." : "No inventory movements in this date range."} />
          ) : (
            <>
              <div className="report-wide">
                <div className="data-table-scroll" data-variant="card">
                  <table className="data-table" style={{ minWidth: 1022 }}>
                    <caption className="visually-hidden">Inventory movement</caption>
                    <colgroup>
                      <col style={{ width: 108 }} />
                      <col style={{ width: 150 }} />
                      <col style={{ width: 112 }} />
                      <col style={{ width: 126 }} />
                      <col />
                      <col style={{ width: 90 }} />
                      <col style={{ width: 96 }} />
                      <col style={{ width: 64 }} />
                      <col style={{ width: 64 }} />
                      <col style={{ width: 82 }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">Date</th>
                        <th scope="col">Type</th>
                        <th scope="col">Transaction</th>
                        <th scope="col">SKU</th>
                        <th scope="col">Item</th>
                        <th scope="col">Brand</th>
                        <th scope="col">Category</th>
                        <th scope="col" className="num">
                          In
                        </th>
                        <th scope="col" className="num">
                          Out
                        </th>
                        <th scope="col" className="num">
                          Balance
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.id}>
                          <td>{row.transactionDate.slice(0, 10)}</td>
                          <td>{row.type}</td>
                          <td>
                            {row.transactionUrl ? (
                              <a href={row.transactionUrl} target="_blank" rel="noopener noreferrer">
                                {row.transaction}
                              </a>
                            ) : (
                              row.transaction
                            )}
                          </td>
                          <td className="mono">{row.sku}</td>
                          <td className="name">{row.name}</td>
                          <td>{row.brand ?? "—"}</td>
                          <td>{row.category ?? "—"}</td>
                          <td className="num">{row.inboundQty}</td>
                          <td className="num">{row.outboundQty}</td>
                          <td className="num strong">{row.endingBalance}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="report-narrow">
                <div className="phone-inset-groups" role="group" aria-label="Inventory movement">
                  {[...phoneGroups].map(([key, group]) => (
                    <section key={key} className="phone-inset">
                      <Text fw={600} size="sm" className="phone-group-title">
                        {group.label}
                      </Text>
                      <Ruled label={group.label}>
                        {group.rows.map((row) => (
                          <RuledRow
                            key={row.id}
                            title={row.type}
                            meta={`${row.transactionDate.slice(0, 10)} · ${row.transaction}`}
                            aside={
                              <>
                                <Text fw={600} size="sm" c={row.inboundQty > 0 ? "var(--ok-fg)" : "var(--warn-fg)"}>
                                  {row.inboundQty > 0 ? `+${row.inboundQty}` : `-${row.outboundQty}`}
                                </Text>
                                <Text size="xs" c="dimmed">
                                  Bal {row.endingBalance}
                                </Text>
                              </>
                            }
                          />
                        ))}
                      </Ruled>
                    </section>
                  ))}
                </div>
              </div>
            </>
          )}
        </ReportSection>
      )}
    </Stack>
  );
}

const SEGMENT_TONES: Omit<Segment, "label" | "value">[] = [
  { tone: "lime" },
  { tone: "ink" },
  { tone: "ink", tint: true },
  { tone: "orange", tint: true },
];

function valueSegments(entries: { label: string; value: number }[]): Segment[] {
  const positive = entries.filter((e) => e.value > 0).sort((a, b) => b.value - a.value);
  const top = positive.slice(0, 3);
  const rest = positive.slice(3).reduce((sum, e) => sum + e.value, 0);
  const combined = rest > 0 ? [...top, { label: "Other", value: rest }] : top;
  return combined.map((entry, index) => ({ ...entry, ...(SEGMENT_TONES[index] ?? { tone: "ink", tint: true }) }));
}

function BundlesReport() {
  const filters = useReportFilters("bundles", { q: "", hideZero: "" });
  const v = useQuery({ queryKey: ["bundles-report"], queryFn: () => get<BundleReport>("/reports/bundles") });
  if (v.error) return <Problem error={v.error} retry={() => v.refetch()} />;
  if (!v.data) return <Loading />;
  const rows = v.data.rows.filter(
    (row) => matches(filters.values.q, row.sku, row.name, ...row.components.flatMap((c) => [c.sku, c.name])) && (filters.values.hideZero !== "1" || row.onHand !== 0),
  );
  const totalCanBuild = rows.reduce((sum, r) => sum + r.onHand, 0);
  const totalValueCents = rows.reduce((sum, r) => sum + r.valueCents, 0);
  const bundleShare = valueSegments(rows.map((r) => ({ label: r.name, value: r.valueCents })));

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Bundles" value={rows.length} />
        <KpiCard label="Can assemble" value={totalCanBuild} />
        <KpiCard label="Component value" value={usd(totalValueCents)} />
      </div>
      {bundleShare.length > 0 ? (
        <Card title="Bundle value share">
          <SegmentBar label={`Total ${usd(totalValueCents)}`} segments={bundleShare} />
        </Card>
      ) : null}
      <ListToolbar
        label="Filter bundles"
        search={{ label: "Search bundles", placeholder: "Search bundle SKU or name", value: filters.values.q, onChange: (value) => filters.set("q", value) }}
        count={{ shown: rows.length, total: v.data.rows.length, noun: "bundle" }}
        filterCount={Number(filters.values.hideZero === "1")}
        clear={filters.active ? filters.clear : undefined}
        filters={<Checkbox label="Hide zero stock" checked={filters.values.hideZero === "1"} onChange={(e) => filters.set("hideZero", e.currentTarget.checked ? "1" : "")} />}
      />
      <ReportSection
        title="Bundles"
        subtitle="A bundle owns no stock: on hand is how many can be made from components now. Its value is already counted in Stock value."
        action={<ExportCsvButton filename="bundles.csv" {...bundlesCsv(rows)} />}
      >
        {rows.length === 0 ? (
          <Ruled label="Bundles" empty={filters.active ? "Nothing matches these filters." : "No bundles yet."} />
        ) : (
          <>
            <div className="report-wide">
              <div className="data-table-scroll" data-variant="card">
                <table className="data-table" style={{ minWidth: 640 }}>
                  <caption className="visually-hidden">Bundles</caption>
                  <colgroup>
                    <col />
                    <col style={{ width: 150 }} />
                    <col style={{ width: 120 }} />
                    <col style={{ width: 90 }} />
                    <col style={{ width: 120 }} />
                    <col style={{ width: 120 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">Bundle Name</th>
                      <th scope="col">Bundle SKU</th>
                      <th scope="col" className="num">
                        Qty per bundle
                      </th>
                      <th scope="col" className="num">
                        On hand
                      </th>
                      <th scope="col" className="num">
                        Average
                      </th>
                      <th scope="col" className="num">
                        Value
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.flatMap((r) => [
                      <tr key={r.itemId}>
                        <td className="strong">{r.name}</td>
                        <td className="mono">{r.sku}</td>
                        <td />
                        <td className="num strong">{r.onHand}</td>
                        <td className="num">{usd(Math.round(r.averageCents))}</td>
                        <td className="num strong">
                          <Money cents={r.valueCents} />
                        </td>
                      </tr>,
                      ...r.components.map((c) => (
                        <tr key={`${r.itemId}-${c.itemId}`}>
                          <td style={{ paddingLeft: "var(--space-6)", color: "var(--text-muted)" }}>{c.name}</td>
                          <td className="mono" style={{ color: "var(--text-muted)" }}>
                            {c.sku}
                          </td>
                          <td className="num" style={{ color: "var(--text-muted)" }}>
                            {c.qtyPerBundle}
                          </td>
                          <td className="num" style={{ color: "var(--text-muted)" }}>
                            {c.onHand}
                          </td>
                          <td className="num" style={{ color: "var(--text-muted)" }}>
                            {usd(Math.round(c.averageCents))}
                          </td>
                          <td />
                        </tr>
                      )),
                    ])}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="report-narrow">
              <div className="phone-inset-groups" role="group" aria-label="Bundles">
                {rows.map((r) => (
                  <section key={r.itemId} className="phone-inset">
                    <Group justify="space-between" align="flex-start" gap="xs" className="phone-group-title">
                      <div>
                        <Text fw={600} size="sm">
                          {r.name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {r.sku} · {r.onHand} can assemble
                        </Text>
                      </div>
                      <Money cents={r.valueCents} strong />
                    </Group>
                    <Ruled label={`${r.name} components`}>
                      {r.components.map((c) => (
                        <RuledRow
                          key={c.itemId}
                          title={c.name}
                          meta={`${c.sku} · ${c.qtyPerBundle} per bundle · ${c.onHand} on hand`}
                          aside={usd(Math.round(c.averageCents))}
                        />
                      ))}
                    </Ruled>
                  </section>
                ))}
              </div>
            </div>
          </>
        )}
      </ReportSection>
    </Stack>
  );
}

function StockValue() {
  const filters = useReportFilters("stock", { q: "", hideZero: "" });
  const v = useQuery({ queryKey: ["valuation"], queryFn: () => get<Valuation>("/reports/valuation") });
  if (v.error) return <Problem error={v.error} retry={() => v.refetch()} />;
  if (!v.data) return <Loading />;
  const rows = v.data.rows.filter((row) => matches(filters.values.q, row.sku, row.name) && (filters.values.hideZero !== "1" || row.onHand !== 0 || row.held !== 0 || binsListed(row)));
  const totalValue = rows.reduce((sum, row) => sum + row.valueCents, 0);
  const totalGl = rows.reduce((sum, row) => sum + row.glCents, 0);
  const totalVariance = totalGl - totalValue;
  const varianceCount = rows.filter((r) => r.varianceCents !== 0).length;

  const byCategory = new Map<string, number>();
  for (const row of rows) {
    const label = row.category || "Uncategorized";
    byCategory.set(label, (byCategory.get(label) ?? 0) + Math.max(0, row.valueCents));
  }
  const categorySegments = valueSegments([...byCategory.entries()].map(([label, value]) => ({ label, value })));

  const phoneGroups = new Map<string, Valuation["rows"]>();
  for (const row of rows) {
    const key = row.category || "Uncategorized";
    const list = phoneGroups.get(key) ?? [];
    list.push(row);
    phoneGroups.set(key, list);
  }

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Stock value" value={usd(totalValue)} />
        <KpiCard label="Ledger value" value={usd(totalGl)} />
        <KpiCard label="Variance" value={usd(totalVariance)} tone={totalVariance !== 0 ? "warn" : undefined} />
      </div>
      {varianceCount > 0 ? (
        <AlertBanner tone="warn" action={<Link className="pi-card-link" to="/reports?tab=books">Books check</Link>}>
          {varianceCount === 1 ? "1 item shows" : `${varianceCount} items show`} a variance between stock valuation and ledger
        </AlertBanner>
      ) : null}
      {categorySegments.length > 0 ? (
        <Card title="Stock value by category">
          <SegmentBar label={`Total ${usd(totalValue)}`} segments={categorySegments} />
        </Card>
      ) : null}
      <ListToolbar
        label="Filter stock value"
        search={{ label: "Search items", placeholder: "Search SKU or name", value: filters.values.q, onChange: (value) => filters.set("q", value) }}
        count={{ shown: rows.length, total: v.data.rows.length, noun: "item" }}
        filterCount={Number(filters.values.hideZero === "1")}
        clear={filters.active ? filters.clear : undefined}
        filters={<Checkbox label="Hide zero stock" checked={filters.values.hideZero === "1"} onChange={(e) => filters.set("hideZero", e.currentTarget.checked ? "1" : "")} />}
      />
      <ReportSection
        title="Stock valuation"
        subtitle="Owned stock value item by item, compared with inventory ledger postings."
        action={<ExportCsvButton filename="stock-value.csv" {...stockValueCsv(rows)} />}
      >
        {rows.length === 0 ? (
          <Ruled label="Stock value" empty={filters.active ? "Nothing matches these filters." : "No stock items yet."} />
        ) : (
          <>
            <div className="report-wide">
              <div className="data-table-scroll" data-variant="card">
                <table className="data-table" style={{ minWidth: 980 }}>
                  <caption className="visually-hidden">Stock value</caption>
                  <colgroup>
                    <col style={{ minWidth: 200 }} />
                    <col style={{ width: 170 }} />
                    <col style={{ width: 90 }} />
                    <col style={{ width: 110 }} />
                    <col style={{ width: 120 }} />
                    <col style={{ width: 120 }} />
                    <col style={{ width: 110 }} />
                    <col style={{ minWidth: 260 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">Item</th>
                      <th scope="col">Brand · Category</th>
                      <th scope="col" className="num">
                        On hand
                      </th>
                      <th scope="col" className="num">
                        Average
                      </th>
                      <th scope="col" className="num">
                        Value
                      </th>
                      <th scope="col" className="num">
                        Ledger
                      </th>
                      <th scope="col" className="num">
                        Awaiting bill
                      </th>
                      <th scope="col">Bins</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.itemId}>
                        <td className="name">
                          {r.sku} · {r.name}
                        </td>
                        <td>{[r.brand, r.category].filter(Boolean).join(" · ") || "—"}</td>
                        <td className="num">{r.onHand}</td>
                        <td className="num">{usd(Math.round(r.averageCents))}</td>
                        <td className="num strong">
                          <Money cents={r.valueCents} />
                        </td>
                        <td className={`num${r.varianceCents ? " warn" : ""}`}>
                          <Money cents={r.glCents} />
                        </td>
                        <td className="num">{r.held || ""}</td>
                        <td><BinGroups row={r} /></td>
                      </tr>
                    ))}
                    <tr style={{ borderTop: "1px solid var(--ink)" }}>
                      <td colSpan={4} className="strong">
                        Total
                      </td>
                      <td className="num strong">
                        <Money cents={totalValue} />
                      </td>
                      <td className={`num strong${totalVariance ? " warn" : ""}`}>
                        <Money cents={totalGl} />
                      </td>
                      <td />
                      <td />
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div className="report-narrow">
              <div className="phone-inset-groups" role="group" aria-label="Stock value">
                {[...phoneGroups].map(([category, groupRows]) => (
                  <section key={category} className="phone-inset">
                    <Group justify="space-between" gap="xs" className="phone-group-title">
                      <Text fw={600} size="sm">
                        {category}
                      </Text>
                      <Money cents={groupRows.reduce((s, r) => s + r.valueCents, 0)} strong />
                    </Group>
                    <Ruled label={category}>
                      {groupRows.map((r) => (
                        <RuledRow
                          key={r.itemId}
                          title={`${r.sku} · ${r.name}`}
                          meta={`${r.onHand} on hand · avg ${usd(Math.round(r.averageCents))}${r.held ? ` · ${r.held} awaiting bill` : ""}`}
                          aside={
                            <>
                              <Money cents={r.valueCents} strong />
                              {binsListed(r) ? <BinGroups row={r} /> : null}
                              {r.varianceCents ? <StatusPill status="OVERDUE" label={`GL ${usd(r.glCents)}`} /> : null}
                            </>
                          }
                        />
                      ))}
                    </Ruled>
                  </section>
                ))}
              </div>
            </div>
          </>
        )}
      </ReportSection>
    </Stack>
  );
}

function HeldStock() {
  const filters = useReportFilters("held", { q: "" });
  const held = useQuery({ queryKey: ["held"], queryFn: () => get<Held>("/reports/held") });
  if (held.error) return <Problem error={held.error} retry={() => held.refetch()} />;
  if (!held.data) return <Loading />;
  const rows = held.data.filter((row) => matches(filters.values.q, row.poNumber, row.vendor?.name, row.item.sku, row.item.name));
  const unitsWaiting = rows.reduce((sum, r) => sum + r.qtyHeld, 0);
  const estimateTotal = rows.reduce((sum, r) => sum + r.estimateCents, 0);
  const staleUnits = rows.filter((r) => r.days > 7).reduce((sum, r) => sum + r.qtyHeld, 0);
  const freshUnits = unitsWaiting - staleUnits;

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Units awaiting bill" value={unitsWaiting} />
        <KpiCard label="Estimated value" value={usd(estimateTotal)} />
        <KpiCard label="Waiting > 7 days" value={staleUnits} tone={staleUnits > 0 ? "warn" : undefined} />
      </div>
      {unitsWaiting > 0 ? (
        <Card title="Wait age" subtitle="Units received at the dock awaiting a vendor bill">
          <SegmentBar
            label={`${plural(unitsWaiting, "unit")} waiting`}
            segments={[
              { label: "7 days or less", value: freshUnits, tone: "lime" },
              { label: "Over 7 days", value: staleUnits, tone: "orange" },
            ]}
          />
        </Card>
      ) : null}
      <ReportSection title="Stock awaiting a bill" subtitle="Received at the dock, counted, not yet sellable or valued. Oldest first.">
        <DataTable
          id="report-held"
          listToolbar={{
            label: "Filter awaiting bill",
            search: { label: "Search awaiting bill", placeholder: "Search PO number, vendor or item", value: filters.values.q, onChange: (value) => filters.set("q", value) },
            count: { shown: rows.length, total: held.data.length, noun: "line" },
            clear: filters.active ? filters.clear : undefined,
          }}
          label="Stock awaiting a bill"
          rows={rows}
          rowKey={(h) => `${h.poId}-${h.item.sku}-${h.receivedAt}`}
          to={(h) => `/orders/${h.poId}`}
          empty={filters.active ? "Nothing matches these filters." : "Nothing is waiting for a bill."}
          columns={[
            { key: "item", label: "Item", primary: true, strong: true, minWidth: 160, render: (h) => h.item.name },
            { key: "sku", label: "SKU", width: 150, mono: true, render: (h) => h.item.sku },
            { key: "qty", label: "Units", width: 80, align: "right", strong: true, render: (h) => h.qtyHeld },
            { key: "po", label: "Order", width: 110, render: (h) => h.poNumber },
            { key: "vendor", label: "Vendor", width: 150, render: (h) => h.vendor?.name ?? "—" },
            { key: "since", label: "Received", width: 120, render: (h) => formatDate(h.receivedAt) },
            { key: "estimate", label: "Estimate", width: 110, align: "right", render: (h) => <Money cents={h.estimateCents} /> },
            {
              key: "days",
              label: "Waiting",
              width: 110,
              align: "right",
              render: (h) => <StatusPill status={h.days > 7 ? "OVERDUE" : "OPEN"} label={plural(h.days, "day")} />,
            },
          ]}
          phoneGroup={(h) => ({ key: h.vendor?.id ?? "unassigned", label: h.vendor?.name ?? "Vendor not set" })}
          phone={(h, grouped) => ({
            title: `${h.qtyHeld} × ${h.item.name}`,
            meta: `${h.poNumber}${!grouped ? ` · ${h.vendor?.name ?? "vendor not set"}` : ""} · since ${formatDate(h.receivedAt)}`,
            aside: (
              <>
                <Money cents={h.estimateCents} strong />
                <StatusPill status={h.days > 7 ? "OVERDUE" : "OPEN"} label={plural(h.days, "day")} />
              </>
            ),
          })}
        />
      </ReportSection>
    </Stack>
  );
}

/** Ordered, not yet at the dock. Each order opens Receive with that order picked. */
function ToReceiveReport() {
  const filters = useReportFilters("toReceive", { q: "", warehouse: "" });
  const data = useQuery({ queryKey: ["to-receive"], queryFn: () => get<ToReceive>("/reports/to-receive") });
  if (data.error) return <Problem error={data.error} retry={() => data.refetch()} />;
  if (!data.data) return <Loading />;
  const warehouses = [
    ...new Map(
      data.data.orders.flatMap((order) =>
        order.warehouse ? [[String(order.warehouse.id), { value: String(order.warehouse.id), label: `${order.warehouse.name} (${order.warehouse.code})` }] as const] : [],
      ),
    ).values(),
  ];
  if (filters.values.warehouse && !warehouses.some((warehouse) => warehouse.value === filters.values.warehouse)) {
    warehouses.push({ value: filters.values.warehouse, label: "Selected warehouse (no open orders)" });
  }
  const orders = data.data.orders.filter(
    (order) =>
      matches(filters.values.q, order.poNumber, order.vendor?.name, ...order.lines.flatMap((line) => [line.item.sku, line.item.name])) &&
      (!filters.values.warehouse || String(order.warehouse?.id) === filters.values.warehouse),
  );
  const totalUnits = orders.reduce((sum, order) => sum + order.units, 0);
  const totalCost = orders.reduce((sum, order) => sum + order.valueCents, 0);
  const billedCost = orders.filter((o) => o.billingStatus === "BILLED").reduce((sum, o) => sum + o.valueCents, 0);
  const draftCost = orders.filter((o) => o.billingStatus === "DRAFT").reduce((sum, o) => sum + o.valueCents, 0);
  const unbilledCost = Math.max(0, totalCost - billedCost - draftCost);

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Open orders" value={orders.length} />
        <KpiCard label="Units to receive" value={totalUnits} />
        <KpiCard label="Order cost" value={usd(totalCost)} />
      </div>
      {totalCost > 0 ? (
        <Card title="Billing status" subtitle="Order value already billed (in transit) vs not yet billed">
          <SegmentBar
            label={`Total ${usd(totalCost)}`}
            segments={[
              { label: "Billed", value: billedCost, tone: "lime" },
              { label: "Draft bill", value: draftCost, tone: "orange", tint: true },
              { label: "Not billed", value: unbilledCost, tone: "ink", tint: true },
            ]}
          />
        </Card>
      ) : null}
      <ReportSection title="Orders to receive" subtitle="Oldest order first. Tap one to receive it.">
        <DataTable
          id="report-to-receive"
          listToolbar={{
            label: "Filter orders to receive",
            search: { label: "Search orders", placeholder: "Search PO number, vendor or item", value: filters.values.q, onChange: (value) => filters.set("q", value) },
            count: { shown: orders.length, total: data.data.orders.length, noun: "order" },
            clear: filters.active ? filters.clear : undefined,
            filterCount: Number(Boolean(filters.values.warehouse)),
            filters: <Select label="Warehouse" placeholder="All warehouses" data={warehouses} value={filters.values.warehouse || null} onChange={(value) => filters.set("warehouse", value ?? "")} clearable searchable maw={280} />,
          }}
          label="Orders to receive"
          rows={orders}
          rowKey={(o) => o.poId}
          to={(o) => `/receive?po=${o.poId}`}
          empty={filters.active ? "Nothing matches these filters." : "Everything ordered has arrived."}
          columns={[
            { key: "po", label: "Order", width: 120, primary: true, strong: true, render: (o) => o.poNumber },
            { key: "vendor", label: "Vendor", width: 160, render: (o) => o.vendor?.name ?? "—" },
            { key: "items", label: "Outstanding", minWidth: 200, render: (o) => o.lines.map((l) => `${l.outstanding} × ${l.item.name}`).join(", ") },
            { key: "wh", label: "Warehouse", width: 140, render: (o) => o.warehouse?.name ?? "—" },
            { key: "status", label: "Billing", width: 120, render: (o) => o.billingStatus },
            {
              key: "days",
              label: "Ordered",
              width: 115,
              align: "right",
              render: (o) => <StatusPill status={o.days > 14 ? "OVERDUE" : "OPEN"} label={`${o.days} ${o.days === 1 ? "day ago" : "days ago"}`} />,
            },
          ]}
          phoneGroup={(o) => ({ key: o.vendor?.id ?? "unassigned", label: o.vendor?.name ?? "Vendor not set" })}
          phone={(o, grouped) => ({
            title: grouped ? o.poNumber : `${o.poNumber} · ${o.vendor?.name ?? "vendor not set"}`,
            meta: (
              <>
                {o.lines.map((l) => (
                  <div key={l.lineId}>
                    {l.outstanding} × {l.item.name}
                    {l.received ? ` (${l.received} of ${l.ordered} already in)` : ""}
                  </div>
                ))}
                <div>
                  {o.warehouse?.name ?? "Warehouse"} · {o.days} {o.days === 1 ? "day ago" : "days ago"}
                </div>
              </>
            ),
            aside: (
              <>
                <Money cents={o.valueCents} strong />
                <StatusPill status={o.billingStatus} />
              </>
            ),
          })}
        />
      </ReportSection>
    </Stack>
  );
}

/** Sold, not yet shipped. Each order opens its sales order page. */
function ToShipReport() {
  const filters = useReportFilters("toShip", { q: "", warehouse: "" });
  const data = useQuery({ queryKey: ["to-ship"], queryFn: () => get<ToShip>("/reports/to-ship") });
  if (data.error) return <Problem error={data.error} retry={() => data.refetch()} />;
  if (!data.data) return <Loading />;
  const warehouses = [
    ...new Map(
      data.data.orders.flatMap((order) =>
        order.warehouse ? [[String(order.warehouse.id), { value: String(order.warehouse.id), label: `${order.warehouse.name} (${order.warehouse.code})` }] as const] : [],
      ),
    ).values(),
  ];
  if (filters.values.warehouse && !warehouses.some((warehouse) => warehouse.value === filters.values.warehouse)) {
    warehouses.push({ value: filters.values.warehouse, label: "Selected warehouse (no open orders)" });
  }
  const orders = data.data.orders.filter(
    (order) =>
      matches(filters.values.q, order.soNumber, order.customer?.name, ...order.lines.flatMap((line) => [line.item.sku, line.item.name])) &&
      (!filters.values.warehouse || String(order.warehouse?.id) === filters.values.warehouse),
  );
  const totalUnits = orders.reduce((sum, order) => sum + order.units, 0);
  const totalValue = orders.reduce((sum, order) => sum + order.valueCents, 0);

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Open orders" value={orders.length} />
        <KpiCard label="Units to ship" value={totalUnits} />
        <KpiCard label="Order value" value={usd(totalValue)} />
      </div>
      <ReportSection title="Orders to ship" subtitle="Oldest order first. Tap one to open it.">
        <DataTable
          id="report-to-ship"
          listToolbar={{
            label: "Filter orders to ship",
            search: { label: "Search orders", placeholder: "Search order number, customer or item", value: filters.values.q, onChange: (value) => filters.set("q", value) },
            count: { shown: orders.length, total: data.data.orders.length, noun: "order" },
            clear: filters.active ? filters.clear : undefined,
            filterCount: Number(Boolean(filters.values.warehouse)),
            filters: <Select label="Warehouse" placeholder="All warehouses" data={warehouses} value={filters.values.warehouse || null} onChange={(value) => filters.set("warehouse", value ?? "")} clearable searchable maw={280} />,
          }}
          label="Orders to ship"
          rows={orders}
          rowKey={(o) => o.soId}
          to={(o) => `/sales/orders/${o.soId}`}
          empty={filters.active ? "Nothing matches these filters." : "Everything sold has shipped."}
          columns={[
            { key: "so", label: "Order", width: 120, primary: true, strong: true, render: (o) => o.soNumber },
            { key: "customer", label: "Customer", width: 160, render: (o) => o.customer?.name ?? "—" },
            { key: "items", label: "Outstanding", minWidth: 200, render: (o) => o.lines.map((l) => `${l.outstanding} × ${l.item.name}`).join(", ") },
            { key: "wh", label: "Warehouse", width: 140, render: (o) => o.warehouse?.name ?? "—" },
            {
              key: "days",
              label: "Ordered",
              width: 115,
              align: "right",
              render: (o) => <StatusPill status={o.days > 14 ? "OVERDUE" : "OPEN"} label={`${o.days} ${o.days === 1 ? "day ago" : "days ago"}`} />,
            },
          ]}
          phoneGroup={(o) => ({ key: o.customer?.id ?? "unassigned", label: o.customer?.name ?? "Customer not set" })}
          phone={(o, grouped) => ({
            title: grouped ? o.soNumber : `${o.soNumber} · ${o.customer?.name ?? "customer not set"}`,
            meta: (
              <>
                {o.lines.map((l) => (
                  <div key={l.lineId}>
                    {l.outstanding} × {l.item.name}
                    {l.shipped ? ` (${l.shipped} of ${l.ordered} already out)` : ""}
                  </div>
                ))}
                <div>
                  {o.warehouse?.name ?? "Warehouse"} · {o.days} {o.days === 1 ? "day ago" : "days ago"}
                </div>
              </>
            ),
            aside: <Money cents={o.valueCents} strong />,
          })}
        />
      </ReportSection>
    </Stack>
  );
}

/** Items at or under their reorder minimum. One draft order per default vendor. */
function ReorderReport() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const filters = useReportFilters("reorder", { q: "" });
  const isPhone = usePhone();
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [creatingFor, setCreatingFor] = useState<number | "selected" | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [quantities, setQuantities] = useState<Record<number, number | string>>({});
  const data = useQuery({ queryKey: ["reorder"], queryFn: () => get<ReorderReportData>("/reports/reorder") });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const deliverTo = warehouseId ?? (warehouses.data?.[0] ? String(warehouses.data[0].id) : null);
  const reportRows = data.data?.rows;
  useEffect(() => {
    if (!reportRows) return;
    const currentIds = new Set(reportRows.map((row) => row.item.id));
    setQuantities((prev) => {
      const removed = Object.keys(prev).map(Number).filter((id) => !currentIds.has(id));
      if (removed.length === 0) return prev;
      const next = { ...prev };
      for (const id of removed) delete next[id];
      return next;
    });
    setSelectedIds((prev) => {
      const next = new Set([...prev].filter((id) => currentIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [reportRows]);
  if (data.error) return <Problem error={data.error} retry={() => data.refetch()} />;
  if (!reportRows) return <Loading />;
  const rows = reportRows.filter((row) => matches(filters.values.q, row.item.sku, row.item.name, row.vendor?.name));
  const groups = new Map<number | string, { vendor: ReorderRow["vendor"]; label: string; rows: ReorderRow[] }>();
  for (const row of rows) {
    const key = row.vendor?.id ?? "unassigned";
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { vendor: row.vendor, label: row.vendor?.name ?? "No default vendor", rows: [row] });
  }
  const rowKey = (row: ReorderRow) => row.item.id;
  const selected = rows.filter((row) => selectedIds.has(rowKey(row)));
  const missingVendorCount = groups.get("unassigned")?.rows.length ?? 0;
  const vendorCount = groups.size - Number(missingVendorCount > 0);
  const orderQty = (row: ReorderRow) => {
    const value = quantities[row.item.id];
    if (value == null || value === row.suggestedQty) return row.suggestedQty;
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
  };
  const suggestedTotal = rows.reduce((sum, row) => sum + (orderQty(row) ?? 0), 0);
  const canCreate = (orderRows: ReorderRow[]) => Boolean(deliverTo) && creatingFor == null
    && orderRows.some((row) => row.vendor && (orderQty(row) ?? 0) > 0)
    && orderRows.every((row) => orderQty(row) != null);

  const createOrders = async (orderRows: ReorderRow[], source: number | "selected") => {
    if (!deliverTo || !canCreate(orderRows)) return;
    const itemIds = orderRows.map(rowKey);
    const overrides = orderRows.flatMap((row) => {
      const qty = orderQty(row);
      return qty != null && qty !== row.suggestedQty ? [{ itemId: row.item.id, qty }] : [];
    });
    setCreatingFor(source);
    try {
      const result = await post<ReorderCreated>("/reports/reorder", {
        itemIds,
        warehouseId: Number(deliverTo),
        quantities: overrides,
      });
      const skipped = result.skipped.filter((row) => row.reason === "no vendor").map((row) => row.name);
      const parts: string[] = [];
      if (result.orders.length) parts.push(`Created ${plural(result.orders.length, "purchase order")}.`);
      if (skipped.length === 1) parts.push(`No vendor set for ${skipped[0]}, so that row was skipped.`);
      else if (skipped.length > 1) parts.push(`No vendor set for ${skipped.join(", ")}, so those rows were skipped.`);
      if (parts.length) toastOk(parts.join(" "));
      else toastOk("Nothing to order.");
      if (result.orders.length) {
        const skippedIds = new Set(result.skipped.map((row) => row.itemId));
        const orderedIds = itemIds.filter((id) => !skippedIds.has(id));
        setQuantities((prev) => {
          const next = { ...prev };
          for (const id of orderedIds) delete next[id];
          return next;
        });
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of orderedIds) next.delete(id);
          return next;
        });
      }
      await queryClient.invalidateQueries({ queryKey: ["reorder"] });
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
      if (result.orders.length) navigate("/orders");
    } catch (error) {
      toastErr(error);
    } finally {
      setCreatingFor(null);
    }
  };

  const quantityInput = (row: ReorderRow) => (
    <div onClick={(event) => event.stopPropagation()}>
      <NumberInput
        aria-label={`Suggested quantity for ${row.item.sku}`}
        value={quantities[row.item.id] ?? row.suggestedQty}
        onChange={(value) => setQuantities((prev) => ({ ...prev, [row.item.id]: value }))}
        error={orderQty(row) == null}
        disabled={creatingFor != null}
        allowDecimal={false}
        allowNegative={false}
        hideControls
        inputMode="numeric"
        size={isPhone ? "sm" : "xs"}
        w={76}
        ml="auto"
      />
    </div>
  );
  const columns: Column<ReorderRow>[] = [
    { key: "item", label: "Item", primary: true, strong: true, minWidth: 160, render: (row) => row.item.name },
    { key: "sku", label: "SKU", width: 140, mono: true, render: (row) => row.item.sku },
    { key: "onHand", label: "On hand", width: 90, align: "right", render: (row) => row.onHand },
    { key: "onOrder", label: "On order", width: 90, align: "right", render: (row) => row.onOrder },
    { key: "awaitingBill", label: "Awaiting bill", width: 115, align: "right", render: (row) => row.awaitingBill },
    { key: "minimum", label: "Minimum", width: 95, align: "right", render: (row) => row.reorderPoint },
    { key: "reorderQty", label: "Reorder qty", width: 105, align: "right", render: (row) => row.reorderQty ?? "—" },
    { key: "suggested", label: "Suggested", width: 105, align: "right", render: quantityInput },
    { key: "vendor", label: "Vendor", width: 170, render: (row) => row.vendor?.name ?? <StatusPill status="DRAFT" label="No vendor" /> },
  ];
  const compactRow = (row: ReorderRow) => ({
    title: row.item.name,
    meta: `${row.item.sku} · on hand ${row.onHand} · on order ${row.onOrder} · awaiting bill ${row.awaitingBill} · min ${row.reorderPoint}`,
    aside: (
      <>
        <Text size="xs" c="dimmed">Suggested</Text>
        {quantityInput(row)}
      </>
    ),
  });
  const selectable = {
    filename: "reorder.csv",
    csv: (row: ReorderRow) => {
      const qty = orderQty(row);
      return {
        SKU: row.item.sku,
        Item: row.item.name,
        Vendor: row.vendor?.name,
        "On hand": row.onHand,
        "On order": row.onOrder,
        "Awaiting bill": row.awaitingBill,
        Minimum: row.reorderPoint,
        "Reorder qty": row.reorderQty,
        Suggested: qty,
        "Last cost": cents(row.item.lastCostCents),
        "Est. cost": qty == null ? null : cents(qty * row.item.lastCostCents),
      };
    },
  };
  const exportSelected = () => {
    const records = selected.map(selectable.csv);
    if (records.length) downloadCsv(selectable.filename, toCsv(Object.keys(records[0]!), records.map(Object.values)));
  };
  const empty = filters.active ? "Nothing matches these filters." : "Nothing is at or under its reorder minimum.";

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Items at minimum" value={rows.length} tone={rows.length > 0 ? "warn" : undefined} />
        <KpiCard label="Suggested units" value={suggestedTotal} />
        <KpiCard label="Default vendors" value={vendorCount} />
      </div>
      {rows.length > 0 ? (
        <Card title="Order readiness">
          <SegmentBar
            label={`${plural(rows.length, "item")} below reorder point`}
            segments={[
              { label: "Vendor assigned", value: rows.length - missingVendorCount, tone: "lime" },
              { label: "No default vendor", value: missingVendorCount, tone: "orange" },
            ]}
          />
        </Card>
      ) : null}
      {warehouses.data && warehouses.data.length > 1 ? (
        <Select label="Deliver to" data={warehouses.data.map((warehouse) => ({ value: String(warehouse.id), label: warehouse.name }))} value={deliverTo} onChange={setWarehouseId} maw={280} />
      ) : null}
      <ReportSection
        title="Items to reorder"
        subtitle="On hand plus units still to receive. The suggested quantity is the reorder quantity, or the shortfall if that is larger, at the item's last cost."
      >
        <ListToolbar
          label="Filter items to reorder"
          search={{ label: "Search items", placeholder: "Search name, SKU or vendor", value: filters.values.q, onChange: (value) => filters.set("q", value) }}
          count={{ shown: rows.length, total: reportRows.length, noun: "item" }}
          clear={filters.active ? filters.clear : undefined}
        />
        {rows.length === 0 ? <Ruled label="Items to reorder" empty={empty} /> : (
          <>
            <div className="report-wide">
              <Stack gap="sm">
                {[...groups].map(([key, { vendor, label, rows: vendorRows }]) => {
                  const units = vendorRows.reduce((sum, row) => sum + (orderQty(row) ?? 0), 0);
                  const cost = vendorRows.reduce((sum, row) => sum + (orderQty(row) ?? 0) * row.item.lastCostCents, 0);
                  return (
                    <Card
                      key={key}
                      className={vendor ? undefined : "pi-reorder-no-vendor"}
                      title={label}
                      subtitle={`${plural(units, "unit")} · ${usd(cost)} estimated cost`}
                      action={vendor && (
                        <Button
                          aria-label={`Create draft PO for ${vendor.name}`}
                          size="compact-md"
                          loading={creatingFor === vendor.id}
                          disabled={!canCreate(vendorRows)}
                          onClick={() => createOrders(vendorRows, vendor.id)}
                        >
                          Create draft PO
                        </Button>
                      )}
                    >
                      <DataTable
                        id={`report-reorder-${key}`}
                        label={`Items to reorder for ${label}`}
                        rows={vendorRows}
                        rowKey={rowKey}
                        empty={empty}
                        columns={columns}
                        phone={compactRow}
                        selectable={selectable}
                      />
                    </Card>
                  );
                })}
              </Stack>
            </div>
            <div className="report-narrow">
              {selected.length > 0 && (
                <Group className="select-bar no-print" role="toolbar" aria-label="Selected rows" justify="space-between" gap="xs">
                  <Text fw={600} role="status">{selected.length} selected</Text>
                  <Group gap="xs">
                    <Button size="compact-md" variant="default" onClick={exportSelected}>Export CSV</Button>
                    <Button size="compact-md" disabled={!canCreate(selected)} loading={creatingFor === "selected"} onClick={() => createOrders(selected, "selected")}>
                      Create purchase orders
                    </Button>
                    <Button size="compact-md" variant="subtle" onClick={() => setSelectedIds(new Set())}>Clear</Button>
                  </Group>
                </Group>
              )}
              <Stack gap="md" role="group" aria-label="Items to reorder">
                {[...groups].map(([key, { vendor, label, rows: vendorRows }]) => (
                  <section key={key} className={vendor ? "phone-inset" : "phone-inset pi-reorder-no-vendor"}>
                    <Title order={2} size="sm" className="phone-group-title">{label}</Title>
                    <Ruled label={label}>
                      {vendorRows.map((row) => (
                        <RuledRow
                          key={rowKey(row)}
                          {...compactRow(row)}
                          title={(
                            <Group gap="xs" wrap="nowrap">
                              <Checkbox
                                size="md"
                                aria-label={`Select ${row.item.name}`}
                                checked={selectedIds.has(rowKey(row))}
                                onChange={(event) => {
                                  const checked = event.currentTarget.checked;
                                  setSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (checked) next.add(rowKey(row));
                                    else next.delete(rowKey(row));
                                    return next;
                                  });
                                }}
                              />
                              {row.item.name}
                            </Group>
                          )}
                        />
                      ))}
                    </Ruled>
                  </section>
                ))}
              </Stack>
            </div>
          </>
        )}
      </ReportSection>
    </Stack>
  );
}
