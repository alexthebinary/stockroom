import { Button, Group, Modal, Select, SimpleGrid, Stack, Text } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IconPlus, IconTruck } from "@tabler/icons-react";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AgingList, type AgingEntry, type AgingParty } from "../../components/AgingList";
import { useFormLink } from "../../components/FormSheet";
import { PullToRefresh } from "../../components/PhoneList";
import { PageTabPanel, PageTabs, usePageTab } from "../../components/PageTabs";
import { AlertBanner, Card, KpiCard } from "../../components/Card";
import { StatusPill } from "../../components/StatusPill";
import { DataTable } from "../../components/DataTable";
import { matchesListSearch } from "../../components/ListToolbar";
import { plural, formatDate, Loading, Money, PageHeader, Problem, toastErr, toastOk, usd } from "../../components/ui";
import { get, post } from "../../lib/api";
import { downloadCsv, toCsv } from "../../lib/csv";
import type { Bill, Item } from "../../lib/types";

const KIND = { INVENTORY: "Stock", FREIGHT_IN: "Freight in", FREIGHT_OUT: "Freight out" } as const;
const days = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
/** A draft shows how long it has waited; a posted bill shows when it is due. */
const dueOrAge = (b: Bill) => (b.status === "DRAFT" ? `${plural(days(b.createdAt), "day")} old` : formatDate(b.dueDate));

const money = (cents: number) => (cents / 100).toFixed(2);

function billStatus(bill: Bill) {
  if (bill.status !== "POSTED") return bill.status;
  if ((bill.openCents ?? 0) > 0) return days(bill.dueDate) > 0 ? "OVERDUE" : "OPEN";
  if (bill.totalCents > 0 && bill.paidCents >= bill.totalCents) return "PAID";
  return "POSTED";
}

/** One row per bill line (stock and service/freight lines), with the documents each bill relates to. */
export function billDetailCsv(bills: Bill[], items: Pick<Item, "id" | "sku" | "name">[] = []) {
  const header = ["Bill", "Bill date", "Vendor", "Type", "Status", "Vendor invoice", "Purchase order", "Related orders", "Line", "Item SKU", "Item / service", "Qty", "Unit cost", "Discount", "Amount", "Freight", "Landed", "Bill total"];
  const poNumbers = new Map<number, string>();
  for (const b of bills) if (b.po) poNumbers.set(b.po.id, b.po.number);
  const rows: (string | number)[][] = [];
  for (const b of bills) {
    const related = (b.targetPoIds ?? []).map((id) => poNumbers.get(id) ?? `PO #${id}`).join("; ");
    b.lines.forEach((l, i) => {
      const item = l.item ?? items.find((x) => x.id === l.itemId);
      rows.push([
        b.number, formatDate(b.billDate), b.vendor?.name ?? "", KIND[b.kind] ?? b.kind, b.status, b.vendorInvoiceNumber ?? "", b.po?.number ?? "", related,
        i + 1, item?.sku ?? "", item?.name ?? l.description ?? "", l.qty, money(l.unitCostCents), money(l.discountCents), money(l.amountCents), money(l.freightCents), money(l.landedCents), money(b.totalCents),
      ]);
    });
  }
  return { header, rows };
}

/** The accounting inbox: what the dock received that needs a bill, then what's posted and unpaid. */
export function BillDesk() {
  const formLink = useFormLink();
  const [params] = useSearchParams();
  const bills = useQuery({ queryKey: ["bills"], queryFn: () => get<Bill[]>("/bills"), refetchInterval: 30_000 });
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const unknown = useQuery({ queryKey: ["unknown"], queryFn: () => get<{ sessionId: number; code: string | null; name: string | null; qty: number; startedBy: string; submittedAt: string }[]>("/receiving/unknown") });
  const drafts = bills.data?.filter((b) => b.status === "DRAFT") ?? [];
  const aging = useQuery({ queryKey: ["ap-aging"], queryFn: () => get<PayablesAging>("/reports/ap-aging"), refetchInterval: 30_000 });
  const groups = aging.data?.vendors.map(({ vendor, totalCents, bills }) => ({ party: vendor, totalCents, entries: bills }));
  const overdueGroups = groups?.flatMap((group) => {
    const entries = group.entries.filter((entry) => entry.bucket !== "current" && entry.openCents > 0);
    return entries.length ? [{ ...group, entries, totalCents: entries.reduce((sum, entry) => sum + entry.openCents, 0) }] : [];
  });
  const overdueCount = overdueGroups?.reduce((sum, group) => sum + group.entries.length, 0) ?? 0;
  const onlyOverdue = params.get("due") === "overdue";
  const vendorCount = groups?.length;
  const billCount = bills.data?.length;
  const subtitle = vendorCount != null && billCount != null
    ? `${plural(vendorCount, "vendor")} · ${plural(billCount, "bill")}. Review, then post.`
    : "Bills from vendors. Review, then post.";
  const tabs = [
    { value: "review", label: "To review", count: bills.data && drafts.length },
    { value: "unpaid", label: "Unpaid", count: groups?.reduce((sum, group) => sum + group.entries.length, 0) },
    { value: "unknown", label: "Unknown items", count: unknown.data?.length },
    { value: "all", label: "All", count: bills.data?.length },
  ];
  const selection = usePageTab(tabs, "unpaid", bills.data ? (drafts.length ? "review" : "unpaid") : undefined);
  const tab = selection.value;
  const allRows = tab === "all" && !bills.error ? bills.data : undefined;
  return (
    <div className="pi-pilot">
      <PullToRefresh onRefresh={() => Promise.all([bills.refetch(), aging.refetch(), unknown.refetch()])}>
        <PageHeader
          title="Bills"
          subtitle={subtitle}
          action={
            <Button component={Link} {...formLink("/bills/freight/new")} leftSection={<IconTruck size={18} />} variant="light">
              Freight bill
            </Button>
          }
        />
        <Stack gap="md">
          <div className="pi-kpis pi-bills-kpis">
            <KpiCard label="We owe" value={usd(groups?.reduce((sum, group) => sum + group.totalCents, 0))} figure={groups?.reduce((sum, group) => sum + group.totalCents, 0)} />
            <KpiCard label="Past due" value={usd(overdueGroups?.reduce((sum, group) => sum + group.totalCents, 0))} figure={overdueGroups?.reduce((sum, group) => sum + group.totalCents, 0)} tone={overdueCount ? "warn" : undefined} />
          </div>
          {overdueCount > 0 ? (
            <AlertBanner action={<Link className="pi-card-link" to={tab === "unpaid" && onlyOverdue ? "/bills?tab=unpaid" : "/bills?tab=unpaid&due=overdue"}>
              {tab === "unpaid" && onlyOverdue ? "Show all unpaid" : "View"}
            </Link>}>
              {overdueCount === 1 ? "1 bill is past due" : `${overdueCount} bills are past due`}
            </AlertBanner>
          ) : null}
          <section className="pi-bills-list">
            <PageTabs tabs={tabs} {...selection} label="Bill views">
              {(viewSwitch) => (
                <>
                  {allRows ? <BillList rows={allRows} review={false} items={items.data} viewSwitch={viewSwitch} /> : viewSwitch}
                  <PageTabPanel value="unknown" className="tab-fade">
                    {unknown.error ? <Problem error={unknown.error} retry={unknown.refetch} /> : unknown.data ? <UnknownItems rows={unknown.data} /> : <Loading />}
                  </PageTabPanel>
                  <PageTabPanel value="unpaid" className="tab-fade">
                    {aging.error ? <Problem error={aging.error} retry={aging.refetch} /> : groups ? <AgingList kind="bill" groups={onlyOverdue ? overdueGroups ?? [] : groups}
                      status={(entry) => entry.bucket !== "current" && entry.openCents > 0 ? "OVERDUE" : "OPEN"}
                      phoneActions={(entry) => {
                        const bill = bills.data?.find((row) => row.id === entry.id);
                        return bill ? billActions(bill, "unpaid") : null;
                      }} /> : <Loading />}
                  </PageTabPanel>
                  <PageTabPanel value="review" className="tab-fade pi-bills-review">
                    {bills.error ? <Problem error={bills.error} retry={bills.refetch} /> : bills.data ? <BillList rows={drafts} review items={items.data} /> : <Loading />}
                  </PageTabPanel>
                  {!allRows ? (
                    <PageTabPanel value="all" className="tab-fade">{bills.error ? <Problem error={bills.error} retry={bills.refetch} /> : <Loading />}</PageTabPanel>
                  ) : null}
                </>
              )}
            </PageTabs>
          </section>
        </Stack>
      </PullToRefresh>
    </div>
  );
}

function billActions(bill: Bill, tab: string) {
  if (bill.status !== "POSTED") return null;
  const canPay = (bill.openCents ?? 0) > 0;
  const canVoid = bill.paidCents === 0 && bill.creditedCents === 0;
  if (!canPay && !canVoid) return null;
  const detail = `/bills/${bill.id}?tab=${tab}`;
  return (
    <>
      {canPay ? <Button component={Link} to={`${detail}&action=pay`} size="compact-md">Pay</Button> : null}
      {canVoid ? <Button component={Link} to={`${detail}&action=void`} size="compact-md" variant="default">Void…</Button> : null}
    </>
  );
}

function BillList({ rows, review, items, viewSwitch }: { rows: Bill[]; review: boolean; items?: Item[]; viewSwitch?: ReactNode }) {
  const [search, setSearch] = useState("");
  const filtered = review ? rows : rows.filter((bill) => matchesListSearch(search, bill.number, bill.vendor?.name, bill.vendorInvoiceNumber, bill.po?.number));
  return (
    <DataTable
      id="bills"
      tabPanel={review ? undefined : "all"}
      listToolbar={review ? undefined : {
        label: "Filter bills",
        viewSwitch,
        search: { label: "Search bills", placeholder: "Bill number, vendor, invoice or purchase order", value: search, onChange: setSearch },
        count: { shown: filtered.length, total: rows.length, noun: "bill" },
        clear: search ? () => setSearch("") : undefined,
        savedViews: {
          storageKey: "bills",
          current: search ? { search } : {},
          apply: (values) => setSearch(values.search ?? ""),
        },
      }}
      label="Bills"
      rows={filtered}
      rowKey={(b) => b.id}
      to={(b) => `/bills/${b.id}${review ? "?tab=review" : "?tab=all"}`}
      selectable={{ filename: "bills-selected.csv", csv: (b) => ({ Bill: b.number, "Bill date": formatDate(b.billDate), "Due / age": dueOrAge(b), Vendor: b.vendor?.name, Type: KIND[b.kind] ?? b.kind, "Vendor invoice": b.vendorInvoiceNumber, Status: b.status, Amount: (((b.status === "POSTED" ? b.openCents : b.totalCents) ?? 0) / 100).toFixed(2) }) }}
      selectionActions={(selected) => (
        <Button
          size="compact-md"
          variant="default"
          onClick={() => {
            const { header, rows } = billDetailCsv(selected, items);
            downloadCsv("bills-detail.csv", toCsv(header, rows));
          }}
        >
          Export CSV detail
        </Button>
      )}
      empty={review ? "Nothing to review. When the dock receives a delivery that isn't billed yet, its draft bill appears here." : search.trim() ? "No bills match this search." : "Nothing here."}
      columns={[
        { key: "number", label: "Bill", width: 104, primary: true, strong: true, render: (b) => b.number },
        { key: "billDate", label: "Bill date", width: 120, render: (b) => formatDate(b.billDate) },
        { key: "vendor", label: "Vendor", minWidth: 148, render: (b) => b.vendor?.name ?? "Vendor not set" },
        { key: "kind", label: "Type", width: 106, render: (b) => KIND[b.kind] },
        { key: "invoice", label: "Vendor invoice", width: 146, render: (b) => b.vendorInvoiceNumber ?? "—" },
        { key: "when", label: "Due / age", width: 120, render: dueOrAge },
        { key: "units", label: "Waiting", width: 86, align: "right", render: (b) => (b.heldUnits ? plural(b.heldUnits, "unit") : "—") },
        { key: "status", label: "Status", width: 94, render: (b) => (!review && b.status === "DRAFT" ? <span data-decision="true"><StatusPill status="DRAFT" /></span> : billStatus(b)) },
        { key: "amount", label: "Amount", width: 110, align: "right", strong: true, render: (b) => <Money cents={b.status === "POSTED" ? b.openCents : b.totalCents} /> },
      ]}
      totals={review
        ? [
            { key: "amount", label: "Total", kind: "sum", format: "money", value: (b) => b.totalCents },
          ]
        : [
            { key: "total", label: "Total", kind: "sum", format: "money", value: (b) => b.totalCents },
            { key: "amount", label: "Balance due", kind: "sum", format: "money", value: (b) => (b.status === "POSTED" ? (b.openCents ?? b.totalCents - (b.paidCents ?? 0) - (b.creditedCents ?? 0)) : 0) },
          ]}
      phoneActions={(b) => billActions(b, review ? "review" : "all")}
      phoneGroup={(b) => ({ key: b.vendor?.id ?? "unassigned", label: b.vendor?.name ?? "Vendor not set" })}
      phone={(b, grouped) => ({
        title: (
          <>
            {grouped ? b.number : b.vendor?.name ?? "Vendor not set"}
            <Text span c="dimmed" fw={400} size="sm">
              {" "}
              · {KIND[b.kind]}
            </Text>
          </>
        ),
        meta: (
          <>
            {!grouped ? b.number : formatDate(b.billDate)}
            {b.vendorInvoiceNumber ? ` · invoice ${b.vendorInvoiceNumber}` : ""}
            {b.status === "DRAFT" ? ` · ${b.source === "SCAN" ? "from the dock, " : ""}${plural(days(b.createdAt), "day")} old` : ` · due ${formatDate(b.dueDate)}`}
            {b.heldUnits ? ` · ${plural(b.heldUnits, "unit")} waiting` : ""}
          </>
        ),
        aside: (
          <>
            <Text fw={600}>
              <Money cents={b.status === "POSTED" ? b.openCents : b.totalCents} />
            </Text>
            {!review && b.status === "DRAFT" ? <span data-decision="true"><StatusPill status={billStatus(b)} /></span> : <StatusPill status={billStatus(b)} />}
          </>
        ),
      })}
    />
  );
}

type PayablesAging = { vendors: { vendor: AgingParty; totalCents: number; bills: AgingEntry[] }[] };

type UnknownRow = { sessionId: number; code: string | null; name: string | null; qty: number; startedBy: string; submittedAt: string };
type Suggestion = { itemId: number; name: string; reason: string };
type SuggestionBody = { judgmentId: number | null; suggestions: Suggestion[] };

function UnknownItems({ rows }: { rows: UnknownRow[] }) {
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const queryClient = useQueryClient();
  const [mapping, setMapping] = useState<{ row: UnknownRow; judgmentId: number | null; suggestedIds: number[] } | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const match = async (row: UnknownRow, chosenId: number, judgmentId: number | null, suggestedIds: number[]) => {
    if (busy) return;
    setBusy(true);
    try {
      await post(`/scan-sessions/${row.sessionId}/resolve`, { code: row.code, name: row.name, itemId: chosenId, learn: row.code != null });
      if (judgmentId != null) {
        const outcome = suggestedIds.includes(chosenId) ? "ACCEPTED" : "CORRECTED";
        try {
          await post(`/ai/judgments/${judgmentId}/outcome`, { outcome, value: { itemId: chosenId } });
        } catch {
          // The match is already saved. A missed note must not look like a failed match.
        }
      }
      toastOk("Matched. The barcode is learned and the units are on their order.");
      setMapping(null);
      setItemId(null);
      queryClient.invalidateQueries();
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  if (rows.length === 0) return <Text c="dimmed">No unknown items. Everything scanned matched the catalog.</Text>;
  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      {rows.map((row, i) => (
        <UnknownCard
          key={i}
          row={row}
          busy={busy}
          onSuggest={(suggestion, body) => match(row, suggestion.itemId, body.judgmentId, body.suggestions.map((s) => s.itemId))}
          onChoose={(body) => {
            setItemId(null);
            setMapping({ row, judgmentId: body?.judgmentId ?? null, suggestedIds: body?.suggestions.map((s) => s.itemId) ?? [] });
          }}
        />
      ))}
      <Modal opened={mapping != null} onClose={() => setMapping(null)} title="Match to an item">
        <Stack>
          <Text size="sm" c="dimmed">
            The barcode is remembered, so next time it scans straight away. The units go onto the delivery's order and wait for its bill.
          </Text>
          <Select data={(items.data ?? []).filter((i) => i.trackingMode === "NONE" && !i.isBundle).map((i) => ({ value: String(i.id), label: `${i.sku} · ${i.name}` }))} value={itemId} onChange={setItemId} searchable label="Item" />
          <Text size="xs" c="dimmed">
            Serial-tracked items need each unit's serial: receive those through a new delivery.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setMapping(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => mapping && itemId && match(mapping.row, Number(itemId), mapping.judgmentId, mapping.suggestedIds)} disabled={!itemId || busy}>
              Match
            </Button>
          </Group>
        </Stack>
      </Modal>
    </SimpleGrid>
  );
}

function UnknownCard({ row, busy, onSuggest, onChoose }: { row: UnknownRow; busy: boolean; onSuggest: (suggestion: Suggestion, body: SuggestionBody) => void; onChoose: (body: SuggestionBody | null) => void }) {
  const params = new URLSearchParams({ sessionId: String(row.sessionId) });
  if (row.code) params.set("code", row.code);
  if (row.name) params.set("name", row.name);
  const suggestions = useQuery({
    queryKey: ["unknown-suggestions", row.sessionId, row.code, row.name],
    retry: false,
    queryFn: async (): Promise<SuggestionBody> => {
      try {
        return await get<SuggestionBody>(`/ai/unknown-suggestions?${params.toString()}`);
      } catch {
        return { judgmentId: null, suggestions: [] };
      }
    },
  });
  const body = suggestions.data ?? null;
  const list = body?.suggestions ?? [];
  return (
    <Card
      title={row.name ?? "No description"}
      subtitle={`Code ${row.code ?? "—"} · ${plural(row.qty, "unit")} · scanned by ${row.startedBy} ${formatDate(row.submittedAt)}`}
    >
      <Stack gap="xs">
        {list.map((suggestion) => (
          <div key={suggestion.itemId}>
            <Button variant="light" disabled={busy} onClick={() => body && onSuggest(suggestion, body)}>
              Match to {suggestion.name}
            </Button>
            <Text size="xs" c="dimmed">
              {suggestion.reason}
            </Text>
          </div>
        ))}
        <Button variant="light" disabled={busy} onClick={() => onChoose(body)} leftSection={<IconPlus size={16} />}>
          Match to an item
        </Button>
      </Stack>
    </Card>
  );
}
