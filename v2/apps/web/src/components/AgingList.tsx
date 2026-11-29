import type { ReactNode } from "react";
import { Group, Stack, Text, Title } from "@mantine/core";
import { KpiCard } from "./Card";
import { DataTable, type Column } from "./DataTable";
import { StatusPill } from "./StatusPill";
import { formatDate, Money, usd } from "./ui";

export type AgingParty = { id: number; name: string };
export type AgingEntry = { id: number; number: string; dueDate: string; openCents: number; bucket: string; vendorInvoiceNumber?: string | null };
export type AgingGroup = { party: AgingParty; totalCents: number; entries: AgingEntry[] };

export function AgingSummary({ groups, kind }: { groups?: AgingGroup[]; kind: "bill" | "invoice" }) {
  const bills = kind === "bill";
  const total = groups?.reduce((sum, group) => sum + group.totalCents, 0);
  const late = groups?.flatMap((group) => group.entries)
    .filter((entry) => entry.bucket !== "current" && (bills || entry.openCents > 0))
    .reduce((sum, entry) => sum + entry.openCents, 0);
  return (
    <div className="pi-kpis pi-bills-kpis">
      <KpiCard label={bills ? "We owe" : "Net receivables"} value={usd(total)} />
      <KpiCard label="Past due" value={usd(late)} tone={late !== undefined && late > 0 ? "warn" : undefined} />
      <KpiCard label={bills ? "Vendors" : "Customers"} value={groups ? String(groups.length) : "—"} />
    </div>
  );
}

export function AgingList({ groups, kind, phoneActions, status }: { groups: AgingGroup[]; kind: "bill" | "invoice"; phoneActions?: (entry: AgingEntry) => ReactNode; status?: (entry: AgingEntry) => string }) {
  const bills = kind === "bill";
  const document = bills ? "Bill" : "Invoice";
  const due = (entry: AgingEntry) => {
    if (!bills && entry.openCents < 0) return "Customer credit";
    if (entry.bucket === "current") return formatDate(entry.dueDate);
    return <Text span inherit c="var(--warn-fg)">{formatDate(entry.dueDate)} · {entry.bucket.replace("-", "–")} days late</Text>;
  };
  const columns: Column<AgingEntry>[] = [
    { key: "number", label: document, primary: true, strong: true, width: 130, render: (entry) => entry.number },
    ...(bills ? [{ key: "vendor-invoice", label: "Vendor invoice", render: (entry: AgingEntry) => entry.vendorInvoiceNumber ?? "—" }] : []),
    { key: "due", label: "Due", render: due },
    ...(status ? [{ key: "status", label: "Status", width: 110, render: status }] : []),
    { key: "open", label: "Open", strong: true, align: "right", width: 120, render: (entry) => <Money cents={entry.openCents} /> },
  ];
  return (
    <Stack gap="lg">
      {groups.length === 0 ? <Text c="dimmed">Nothing owed.</Text> : null}
      {groups.map(({ party, totalCents, entries }) => (
        <Stack key={party.id} component="section" className="aging-group" aria-labelledby={`aging-${kind}-${party.id}`} gap="xs">
          <Group justify="space-between" gap="xs">
            <Title className="phone-group-title" id={`aging-${kind}-${party.id}`} order={2} size="h3">{party.name}</Title>
            <Money cents={totalCents} strong />
          </Group>
          <DataTable
            variant="card"
            label={`${document}s for ${party.name}`}
            rows={entries}
            rowKey={(entry) => entry.id}
            to={(entry) => bills ? `/bills/${entry.id}?tab=unpaid` : `/sales/invoices/${entry.id}?tab=unpaid`}
            phoneActions={phoneActions}
            empty="Nothing owed."
            columns={columns}
            phone={(entry) => ({
              title: entry.number,
              meta: <>{entry.vendorInvoiceNumber ? `Invoice ${entry.vendorInvoiceNumber} · ` : ""}{bills || entry.openCents > 0 ? "Due " : ""}{due(entry)}</>,
              aside: <><Money cents={entry.openCents} strong />{status ? <StatusPill status={status(entry)} /> : null}</>,
            })}
          />
        </Stack>
      ))}
    </Stack>
  );
}
