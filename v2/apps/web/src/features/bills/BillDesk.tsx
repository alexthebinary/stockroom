import { Badge, Button, Card, Modal, Select, SimpleGrid, Stack, Tabs, Text } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IconPlus, IconTruck } from "@tabler/icons-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AgingList, type AgingEntry, type AgingParty } from "../../components/AgingList";
import { DataTable } from "../../components/DataTable";
import { plural, formatDate, Loading, Money, PageHeader, Problem, StatusBadge, toastErr, toastOk } from "../../components/ui";
import { get, post } from "../../lib/api";
import { downloadCsv, toCsv } from "../../lib/csv";
import type { Bill, Item } from "../../lib/types";

const KIND = { INVENTORY: "Stock", FREIGHT_IN: "Freight in", FREIGHT_OUT: "Freight out" } as const;
const days = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
/** A draft shows how long it has waited; a posted bill shows when it is due. */
const dueOrAge = (b: Bill) => (b.status === "DRAFT" ? `${plural(days(b.createdAt), "day")} old` : formatDate(b.dueDate));

const money = (cents: number) => (cents / 100).toFixed(2);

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
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab") ?? "";
  const tab = ["unpaid", "unknown", "all"].includes(requested) ? requested : "review";
  const bills = useQuery({ queryKey: ["bills"], queryFn: () => get<Bill[]>("/bills"), refetchInterval: 30_000 });
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const unknown = useQuery({ queryKey: ["unknown"], queryFn: () => get<{ sessionId: number; code: string | null; name: string | null; qty: number; startedBy: string; submittedAt: string }[]>("/receiving/unknown") });
  const drafts = bills.data?.filter((b) => b.status === "DRAFT") ?? [];
  const billList = bills.error ? <Problem error={bills.error} retry={bills.refetch} /> : bills.data
    ? <BillList rows={tab === "review" ? drafts : bills.data} review={tab === "review"} items={items.data} />
    : <Loading />;
  return (
    <>
      <PageHeader
        title="Bills"
        subtitle="Vendor bills are the only purchase documents that post money. Review what the dock received, then post."
        action={
          <Button component={Link} to="/bills/freight/new" leftSection={<IconTruck size={18} />} variant="light">
            Freight bill
          </Button>
        }
      />
      <Tabs value={tab} onChange={(value) => setParams((previous) => {
        const next = new URLSearchParams(previous);
        if (value && value !== "review") next.set("tab", value);
        else next.delete("tab");
        return next;
      }, { replace: true })} keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="review" rightSection={drafts.length ? <Badge size="sm">{drafts.length}</Badge> : null}>
            To review
          </Tabs.Tab>
          <Tabs.Tab value="unpaid">Unpaid</Tabs.Tab>
          <Tabs.Tab value="unknown" rightSection={unknown.data?.length ? <Badge size="sm" color="orange">{unknown.data.length}</Badge> : null}>
            Unknown items
          </Tabs.Tab>
          <Tabs.Tab value="all">All</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="unknown" className="tab-fade">
          {unknown.error ? <Problem error={unknown.error} retry={unknown.refetch} /> : unknown.data ? <UnknownItems rows={unknown.data} /> : <Loading />}
        </Tabs.Panel>
        <Tabs.Panel value="unpaid" className="tab-fade">
          <UnpaidBills />
        </Tabs.Panel>
        <Tabs.Panel value="review" className="tab-fade">{billList}</Tabs.Panel>
        <Tabs.Panel value="all" className="tab-fade">{billList}</Tabs.Panel>
      </Tabs>
    </>
  );
}

function BillList({ rows, review, items }: { rows: Bill[]; review: boolean; items?: Item[] }) {
  return (
    <DataTable
      id="bills"
      label="Bills"
      rows={rows}
      rowKey={(b) => b.id}
      to={(b) => `/bills/${b.id}${!review ? "?tab=all" : ""}`}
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
          Export CSV Detail
        </Button>
      )}
      empty={review ? "Nothing to review. When the dock receives a delivery that isn't billed yet, its draft bill appears here." : "Nothing here."}
      columns={[
        { key: "number", label: "Bill", width: 130, primary: true, strong: true, render: (b) => b.number },
        { key: "billDate", label: "Bill date", width: 130, render: (b) => formatDate(b.billDate) },
        { key: "vendor", label: "Vendor", render: (b) => b.vendor?.name ?? "Vendor not set" },
        { key: "kind", label: "Type", width: 130, render: (b) => KIND[b.kind] },
        { key: "invoice", label: "Vendor invoice", width: 150, render: (b) => b.vendorInvoiceNumber ?? "—" },
        { key: "when", label: "Due / age", width: 150, render: dueOrAge },
        { key: "units", label: "Waiting", width: 100, align: "right", render: (b) => (b.heldUnits ? plural(b.heldUnits, "unit") : "—") },
        { key: "status", label: "Status", width: 120, render: (b) => <StatusBadge status={b.status} /> },
        { key: "amount", label: "Amount", width: 120, align: "right", strong: true, render: (b) => <Money cents={b.status === "POSTED" ? b.openCents : b.totalCents} /> },
      ]}
      phone={(b) => ({
        title: (
          <>
            {b.vendor?.name ?? "Vendor not set"}
            <Text span c="dimmed" fw={400} size="sm">
              {" "}
              · {KIND[b.kind]}
            </Text>
          </>
        ),
        meta: (
          <>
            {b.number}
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
            <StatusBadge status={b.status} />
          </>
        ),
      })}
    />
  );
}

type PayablesAging = { vendors: { vendor: AgingParty; totalCents: number; bills: AgingEntry[] }[] };

function UnpaidBills() {
  const aging = useQuery({ queryKey: ["ap-aging"], queryFn: () => get<PayablesAging>("/reports/ap-aging"), refetchInterval: 30_000 });
  if (aging.error) return <Problem error={aging.error} retry={aging.refetch} />;
  if (!aging.data) return <Loading />;
  return <AgingList kind="bill" groups={aging.data.vendors.map(({ vendor, totalCents, bills }) => ({ party: vendor, totalCents, entries: bills }))} />;
}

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
          <Button onClick={() => mapping && itemId && match(mapping.row, Number(itemId), mapping.judgmentId, mapping.suggestedIds)} disabled={!itemId || busy}>
            Match
          </Button>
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
    <Card withBorder className="section">
      <Text fw={600}>{row.name ?? "No description"}</Text>
      <Text size="sm" c="dimmed">
        Code {row.code ?? "—"} · {plural(row.qty, "unit")} · scanned by {row.startedBy} {formatDate(row.submittedAt)}
      </Text>
      <Stack gap="xs" mt="sm">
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
