import { Anchor, Button, Group, Stack, Text, Title } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { KpiCard } from "../../components/Card";
import { DataTable } from "../../components/DataTable";
import { HoldToConfirmButton } from "../../components/kitchen/HoldToConfirmButton";
import { StatusPill } from "../../components/StatusPill";
import { formatDate, Loading, Money, PageHeader, Problem, toastErr, toastOk, usd } from "../../components/ui";
import { get, post } from "../../lib/api";
import { refundMethodLabel } from "./refundMethods";

type InvoiceLink = { id: number; number: string };
export type CustomerRefundDocument = {
  id: number; number: string; status: string; version: number; amountCents: number; method: string;
  refundedAt: string; actor: string; memo: string | null; voidedAt: string | null; voidedBy: string | null;
  customer: { id: number; name: string };
  requestedInvoice: InvoiceLink | null;
  allocations: { invoiceId: number; amountCents: number; invoice: InvoiceLink }[];
  entries: { id: number; number: string; reversesId: number | null }[];
};

/** Customer refund document (Q22): who was refunded, how much, from which invoice credit, and its journal entries. */
export function CustomerRefundDetail() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ["customer-refund", id], queryFn: () => get<CustomerRefundDocument>(`/customer-refunds/${id}`) });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (q.error) return <Problem error={q.error} retry={() => q.refetch()} />;
  if (!q.data) return <Loading />;
  const r = q.data;
  const voidRefund = async () => {
    setBusy(true);
    try {
      await post(`/customer-refunds/${r.id}/void`, { version: r.version });
      setConfirming(false);
      toastOk(`${r.number} voided`);
      await queryClient.invalidateQueries();
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  const back = r.requestedInvoice
    ? { to: `/sales/invoices/${r.requestedInvoice.id}`, label: r.requestedInvoice.number }
    : { to: "/sales/invoices", label: "Invoices" };
  const action = r.status === "POSTED" ? confirming ? (
    <Group gap="xs">
      <Button variant="subtle" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
      <HoldToConfirmButton tone="danger" onConfirm={voidRefund} busy={busy} confirmed="Voiding…">
        Hold to void {r.number}
      </HoldToConfirmButton>
    </Group>
  ) : <Button variant="default" onClick={() => setConfirming(true)} aria-label={`Void ${r.number}`}>Void…</Button> : undefined;
  const journal = r.entries.map((entry) => entry.number).join(", ");
  return (
    <div className="pi-pilot">
      <Stack gap="md">
        <PageHeader back={back} title={r.number} subtitle={`Customer refund · ${r.customer.name} · ${formatDate(r.refundedAt)} · ${r.actor}`} action={action} />
        <Group gap="xs"><StatusPill status={r.status} /></Group>
        <div className="pi-kpis">
          <KpiCard label="Refunded" value={usd(r.amountCents)} />
          <KpiCard label="Method" value={refundMethodLabel(r.method)} />
          <KpiCard label="Invoices" value={r.allocations.length} />
        </div>
        <Stack gap={4}>
          <Text size="sm">Customer: {r.customer.name}</Text>
          {r.memo ? <Text size="sm">Memo: {r.memo}</Text> : null}
          {r.status === "VOID" && r.voidedAt ? <Text size="sm">Voided {formatDate(r.voidedAt)}{r.voidedBy ? ` by ${r.voidedBy}` : ""}</Text> : null}
          {journal ? (
            <Text size="sm">
              Journal: <Anchor component={Link} to={`/reports?cat=accounting&tab=journal&journal_q=${encodeURIComponent(r.number)}`}>{journal}</Anchor>
            </Text>
          ) : null}
        </Stack>
        <Stack gap="xs">
          <Title order={2} size="md" fw={600}>Invoice credit used</Title>
          <DataTable
            variant="card"
            label="Invoices this refund was applied to"
            rows={r.allocations}
            rowKey={(a) => a.invoiceId}
            phoneInset
            empty="No invoices on this refund."
            columns={[
              { key: "invoice", label: "Invoice", primary: true, strong: true, render: (a) => <Anchor component={Link} to={`/sales/invoices/${a.invoice.id}`}>{a.invoice.number}</Anchor> },
              { key: "amount", label: "Amount", width: 140, align: "right", strong: true, render: (a) => <Money cents={a.amountCents} /> },
            ]}
            phone={(a) => ({
              title: <Anchor component={Link} to={`/sales/invoices/${a.invoice.id}`}>{a.invoice.number}</Anchor>,
              meta: "Invoice credit",
              aside: <span className="fig"><Money cents={a.amountCents} /></span>,
            })}
          />
        </Stack>
      </Stack>
    </div>
  );
}
