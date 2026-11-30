import { Stack, Text, Title } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { KpiCard } from "../../components/Card";
import { DataTable } from "../../components/DataTable";
import { StatusPill } from "../../components/StatusPill";
import { get } from "../../lib/api";
import { formatDate, Loading, Money, PageHeader, Problem, plural, usd } from "../../components/ui";

type Named = { id: number; sku: string; name: string } | null;
type Receipt = {
  id: number; number: string; state: string; receivedAt: string; receivedBy: string; notes: string | null;
  po: { id: number; number: string };
  vendor: { id: number; name: string } | null;
  warehouse: { id: number; name: string; code: string } | null;
  lines: { id: number; qty: number; landedQty: number; valueCents: number; item: Named }[];
};
type Adjustment = {
  number: string; type: string; date: string; actor: string; qty: number;
  lines: { id: number; qty: number; valueCents: number | null; item: Named; warehouse: { id: number; name: string; code: string } | null }[];
};

function receiptPill(state: string) {
  return <StatusPill status={state} label={state === "PARTIAL" ? "Part posted" : undefined} />;
}

/** A warehouse receipt (WH-IN): what physically arrived, against which order. */
export function ReceiptDetail() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ["receipt", id], queryFn: () => get<Receipt>(`/receipts/${id}`) });
  if (q.error) return <Problem error={q.error} retry={() => q.refetch()} />;
  if (!q.data) return <Loading />;
  const r = q.data;
  const units = r.lines.reduce((n, l) => n + l.qty, 0);
  return (
    <div className="pi-pilot">
      <Stack gap="md">
        <PageHeader
          back={{ to: "/items?tab=receipts", label: "Stock" }}
          title={r.number}
          subtitle={`${r.vendor?.name ?? "Vendor not set"} · Received ${formatDate(r.receivedAt)} by ${r.receivedBy}`}
          action={receiptPill(r.state)}
        />
        <div className="pi-kpis">
          <KpiCard label="Order" value={r.po.number} to={`/orders/${r.po.id}`} />
          <KpiCard label="Warehouse" value={r.warehouse ? `${r.warehouse.name} (${r.warehouse.code})` : "—"} />
          <KpiCard label="Units" value={plural(units, "unit")} />
        </div>
        <Stack gap="xs">
          <div>
            <Title order={2} size="md" fw={600}>Lines</Title>
            {r.notes ? <Text size="sm" c="dimmed">{r.notes}</Text> : null}
          </div>
          <DataTable
            variant="card"
            label="Receipt lines"
            rows={r.lines}
            rowKey={(l) => l.id}
            phoneInset
            empty="No lines on this receipt."
            columns={[
              { key: "item", label: "Item", primary: true, strong: true, render: (l) => l.item?.name ?? "Unknown item" },
              { key: "sku", label: "SKU", width: 160, mono: true, render: (l) => l.item?.sku ?? "—" },
              { key: "qty", label: "Counted", width: 110, align: "right", strong: true, render: (l) => l.qty },
              { key: "value", label: "Value", width: 140, align: "right", render: (l) => (l.valueCents ? <Money cents={l.valueCents} /> : <StatusPill status="PENDING_BILL" />) },
            ]}
            phone={(l) => ({
              title: l.item?.name ?? "Unknown item",
              meta: l.item?.sku ?? "No SKU",
              aside: (
                <>
                  <span className="fig">{l.qty}</span>
                  <span className={l.valueCents ? "fig-unit" : "fig-unit fig-warn"}>{l.valueCents ? <Money cents={l.valueCents} /> : "awaiting bill"}</span>
                </>
              ),
            })}
          />
        </Stack>
      </Stack>
    </div>
  );
}

/** A stock adjustment or opening stock (ADJ): every item line it moved. */
export function AdjustmentDetail() {
  const { number } = useParams();
  const q = useQuery({ queryKey: ["adjustment", number], queryFn: () => get<Adjustment>(`/other-transactions/${encodeURIComponent(number ?? "")}`) });
  if (q.error) return <Problem error={q.error} retry={() => q.refetch()} />;
  if (!q.data) return <Loading />;
  const a = q.data;
  const valued = a.lines.some((l) => l.valueCents != null);
  const totalValueCents = a.lines.reduce((sum, l) => sum + (l.valueCents ?? 0), 0);
  return (
    <div className="pi-pilot">
      <Stack gap="md">
        <PageHeader back={{ to: "/items?tab=adjustments", label: "Stock" }} title={a.number} subtitle={`${a.type} · ${formatDate(a.date)} · ${a.actor}`} />
        <div className="pi-kpis">
          <KpiCard label="Net change" value={`${a.qty > 0 ? "+" : ""}${plural(a.qty, "unit")}`} tone={a.qty < 0 ? "warn" : undefined} />
          {valued ? <KpiCard label="Total value" value={usd(totalValueCents)} /> : <KpiCard label="Type" value={a.type} />}
          <KpiCard label="Lines" value={a.lines.length} />
        </div>
        <Stack gap="xs">
          <Title order={2} size="md" fw={600}>Lines</Title>
          <DataTable
            variant="card"
            label="Adjustment lines"
            rows={a.lines}
            rowKey={(l) => l.id}
            phoneInset
            phoneGroup={(l) => ({ key: l.warehouse?.id ?? "none", label: l.warehouse?.name ?? "No warehouse" })}
            empty="No lines on this adjustment."
            columns={[
              { key: "item", label: "Item", primary: true, strong: true, render: (l) => l.item?.name ?? "Unknown item" },
              { key: "sku", label: "SKU", width: 150, mono: true, render: (l) => l.item?.sku ?? "—" },
              { key: "warehouse", label: "Warehouse", minWidth: 140, render: (l) => l.warehouse?.name ?? "—" },
              { key: "qty", label: "Change", width: 110, align: "right", strong: true, render: (l) => `${l.qty > 0 ? "+" : ""}${l.qty}` },
              { key: "value", label: "Value", width: 120, align: "right", render: (l) => (l.valueCents != null ? <Money cents={l.valueCents} /> : "—") },
            ]}
            phone={(l, grouped) => ({
              title: l.item?.name ?? "Unknown item",
              meta: [l.item?.sku, grouped ? null : l.warehouse?.name].filter(Boolean).join(" · ") || "No SKU",
              aside: (
                <>
                  <span className="fig">{l.qty > 0 ? "+" : ""}{l.qty}</span>
                  <span className="fig-unit">{l.valueCents != null ? <Money cents={l.valueCents} /> : "—"}</span>
                </>
              ),
            })}
          />
        </Stack>
      </Stack>
    </div>
  );
}
