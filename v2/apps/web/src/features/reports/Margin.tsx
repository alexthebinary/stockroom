import { Button, Checkbox, Group, NumberInput, Stack, Text } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IconDownload } from "@tabler/icons-react";
import { useState } from "react";
import { Card, KpiCard } from "../../components/Card";
import { DataTable, type Column } from "../../components/DataTable";
import { Loading, plural, Problem, usd } from "../../components/ui";
import { get } from "../../lib/api";
import { downloadCsv, toCsv } from "../../lib/csv";
import { BulkEdit } from "../settings/BulkEdit";

type MarginRow = {
  item: { id: number; sku: string; name: string; brand: string | null; category: string | null };
  priceCents: number | null;
  avgCostCents: number | null;
  lastCostCents: number;
  marginCents: number | null;
  marginPct: number | null;
  driftCents: number | null;
  driftPct: number | null;
};

const percent = (value: number | null) => value == null ? "—" : `${value.toFixed(1)}%`;
const lowMarginThreshold = 20;
const itemLabel = ({ item }: MarginRow) => `${item.sku} · ${item.name}`;

const columns: Column<MarginRow>[] = [
  { key: "item", label: "Item", primary: true, minWidth: 200, render: itemLabel },
  { key: "price", label: "Price", width: 90, align: "right", render: (row) => usd(row.priceCents) },
  { key: "avgCost", label: "Average cost", width: 110, align: "right", render: (row) => usd(row.avgCostCents) },
  { key: "lastCost", label: "Last cost", width: 100, align: "right", render: (row) => usd(row.lastCostCents) },
  { key: "margin", label: "Margin", width: 90, align: "right", render: (row) => usd(row.marginCents) },
  { key: "marginPct", label: "Margin %", width: 90, align: "right", strong: true, render: (row) => percent(row.marginPct) },
  { key: "drift", label: "Cost drift", width: 95, align: "right", render: (row) => usd(row.driftCents) },
  { key: "driftPct", label: "Cost drift %", width: 105, align: "right", render: (row) => percent(row.driftPct) },
];

const filename = "margin.csv";
const dollars = (cents: number | null) => cents == null ? null : cents / 100;

function exportMargin(rows: MarginRow[]) {
  downloadCsv(filename, toCsv(
    ["SKU", "Item", "Brand", "Category", "Price", "Average cost", "Last cost", "Margin", "Margin %", "Cost drift", "Cost drift %"],
    rows.map((r) => [r.item.sku, r.item.name, r.item.brand, r.item.category, dollars(r.priceCents), dollars(r.avgCostCents), dollars(r.lastCostCents), dollars(r.marginCents), r.marginPct, dollars(r.driftCents), r.driftPct]),
  ));
}

export function Margin() {
  const [below, setBelow] = useState<number | string>("");
  const [aboveAverage, setAboveAverage] = useState(false);
  const queryClient = useQueryClient();
  const report = useQuery({ queryKey: ["margin"], queryFn: () => get<{ rows: MarginRow[] }>("/reports/margin"), staleTime: 0 });
  if (report.error) return <Problem error={report.error} retry={() => report.refetch()} />;
  if (!report.data) return <Loading />;

  const limit = below !== "" && Number.isFinite(Number(below)) ? Number(below) : null;
  const rows = report.data.rows.filter((row) =>
    (limit == null || (row.marginPct != null && row.marginPct < limit))
    && (!aboveAverage || (row.driftCents ?? 0) > 0),
  );
  const margins = rows.flatMap((row) => row.marginPct == null ? [] : [row.marginPct]);
  const averageMargin = margins.length ? margins.reduce((sum, value) => sum + value, 0) / margins.length : null;
  const higherLastCost = rows.filter((row) => (row.driftCents ?? 0) > 0).length;
  const lowMargins = margins.filter((margin) => margin < lowMarginThreshold).length;
  const marginSummary = `${plural(lowMargins, "item")} ${lowMargins === 1 ? "has" : "have"} a margin below ${lowMarginThreshold}%`;
  const costSummary = `last cost is above average for ${plural(higherLastCost, "item")}`;
  const summary = rows.length === 0 ? "No items to compare."
    : margins.length === 0 ? `No margins available, and ${costSummary}.`
    : `${marginSummary}, and ${costSummary}.`;
  const refresh = async () => {
    await Promise.all(["margin", "items", "item-facets"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  };

  return (
    <Stack gap="md">
      <div className="pi-kpis">
        <KpiCard label="Items shown" value={rows.length} />
        <KpiCard label="Average margin" value={percent(averageMargin)} />
        <KpiCard label="Items with higher last cost" value={higherLastCost} tone={higherLastCost ? "warn" : undefined} />
      </div>
      <p className="pi-data-summary" data-tone={lowMargins || higherLastCost ? "warn" : undefined}>{summary}</p>
      <Group align="end" gap="md" className="no-print">
        <NumberInput label="Margin below %" value={below} onChange={setBelow} hideControls w={160} />
        <Checkbox label="Last cost above average" checked={aboveAverage} onChange={(event) => setAboveAverage(event.currentTarget.checked)} mb="xs" />
      </Group>
      <Card title="Item margins" action={rows.length > 0 ? (
        <Button variant="default" size="compact-md" leftSection={<IconDownload size={16} aria-hidden="true" />} onClick={() => exportMargin(rows)}>
          Export shown CSV
        </Button>
      ) : undefined}>
        <DataTable
          label="Item margins"
          rows={rows}
          rowKey={(row) => row.item.id}
          columns={columns}
          empty={limit != null || aboveAverage ? "Nothing matches these filters." : "No active stock items yet."}
          phone={(row) => ({
            title: itemLabel(row),
            meta: `Price ${usd(row.priceCents)} · Avg ${usd(row.avgCostCents)} · Last ${usd(row.lastCostCents)}`,
            aside: <Text size="sm" fw={600}>{percent(row.marginPct)}</Text>,
          })}
          selectable={{ filename }}
          selectionActions={(selected) => <>
            <BulkEdit items={selected.map((row) => row.item)} onApplied={refresh} />
            <Button size="compact-md" variant="default" onClick={() => exportMargin(selected)}>Export CSV</Button>
          </>}
        />
      </Card>
    </Stack>
  );
}
