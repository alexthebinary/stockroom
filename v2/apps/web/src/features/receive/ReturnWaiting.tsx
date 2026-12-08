import { Anchor, Button, MultiSelect, NumberInput, Stack, Text } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { issueVendorReturn, loadPendingReturns, receiveCustomerReturn } from "../../api/returns";
import { AlertBanner, Card } from "../../components/Card";
import { formatDate, toastOk } from "../../components/ui";
import type { PendingCustomerReturn, PendingCustomerReturnLine, PendingVendorReturn, PendingVendorReturnLine } from "../../lib/types";

const pendingKey = ["returns-pending"] as const;

export function usePendingReturns(enabled = true) {
  return useQuery({ queryKey: pendingKey, queryFn: loadPendingReturns, enabled });
}

function wholeQty(value: number | string, max: number) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.trunc(n)));
}

function CustomerReturnCard({ doc }: { doc: PendingCustomerReturn }) {
  const queryClient = useQueryClient();
  const [qty, setQty] = useState<Record<number, number>>(() => Object.fromEntries(doc.lines.map((line) => [line.lineId, line.pending])));
  const [serials, setSerials] = useState<Record<number, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string>();
  const chosenQty = (line: PendingCustomerReturnLine) => qty[line.lineId] ?? line.pending;
  const serialProblem = (line: PendingCustomerReturnLine) => {
    const count = chosenQty(line);
    if (line.trackingMode !== "SERIAL" || count < 1) return null;
    const picked = serials[line.lineId] ?? [];
    return picked.length === count ? null : `Choose ${count} serial${count === 1 ? "" : "s"} for ${line.name}.`;
  };
  const problems = doc.lines.map(serialProblem).filter((problem): problem is string => problem != null);
  const lines = doc.lines.flatMap((line) => {
    const count = chosenQty(line);
    if (count < 1) return [];
    const body: { lineId: number; qty: number; serials?: string[] } = { lineId: line.lineId, qty: count };
    if (line.trackingMode === "SERIAL") body.serials = serials[line.lineId] ?? [];
    return [body];
  });
  const receive = async () => {
    setTried(true);
    if (busy || lines.length === 0 || problems.length > 0) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await receiveCustomerReturn(doc.returnId, lines);
      toastOk(`Received ${result.number}`);
      await queryClient.invalidateQueries({ queryKey: pendingKey });
      await queryClient.invalidateQueries({ queryKey: ["sales-returns"] });
      await queryClient.invalidateQueries({ queryKey: ["sales-return", String(doc.returnId)] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap="sm">
      <div>
        <Anchor component={Link} to={`/sales/returns/${doc.returnId}`} fw={600}>{doc.number}</Anchor>
        <Text size="sm" c="dimmed">{doc.customer.name} · {formatDate(doc.date)}</Text>
      </div>
      {doc.lines.map((line) => {
        const count = chosenQty(line);
        const problem = serialProblem(line);
        return (
          <Stack key={line.lineId} gap="xs">
            <Text size="sm">{line.sku} · {line.name}</Text>
            <NumberInput
              label={`Quantity for ${line.name}`}
              description={`${line.pending} waiting`}
              value={count}
              min={0}
              max={line.pending}
              allowDecimal={false}
              hideControls
              disabled={busy}
              onChange={(value) => setQty((current) => ({ ...current, [line.lineId]: wholeQty(value, line.pending) }))}
              styles={{ input: { minHeight: 48 } }}
            />
            {line.trackingMode === "SERIAL" && count > 0 ? (
              <MultiSelect
                label={`Serials for ${line.name}`}
                description="One serial for each unit being received."
                data={line.serials}
                value={(serials[line.lineId] ?? []).slice(0, count)}
                onChange={(next) => setSerials((current) => ({ ...current, [line.lineId]: next.slice(0, count) }))}
                searchable
                disabled={busy}
                error={tried ? problem ?? undefined : undefined}
                styles={{ input: { minHeight: 48 } }}
              />
            ) : null}
          </Stack>
        );
      })}
      {lines.length === 0 ? <Text size="sm" c="dimmed">Enter a quantity for at least one line.</Text> : null}
      {error ? <AlertBanner tone="error" action={null}>The return was not received. {error}</AlertBanner> : null}
      <Button style={{ minHeight: 48 }} loading={busy} disabled={busy || lines.length === 0} onClick={() => void receive()}>
        Receive return
      </Button>
    </Stack>
  );
}

/** Posted customer returns whose shipped units still need a warehouse receipt. Hidden when none are waiting, unless the receipt type is selected. */
export function CustomerReturnsWaiting({ showEmpty = false, returnId }: { showEmpty?: boolean; returnId?: number }) {
  const pending = usePendingReturns();
  const rows = (pending.data?.customerReturns ?? []).filter((doc) => returnId == null || doc.returnId === returnId);
  if (pending.error) {
    return <AlertBanner tone="error" action={null}>Customer returns waiting could not be loaded. {pending.error instanceof Error ? pending.error.message : String(pending.error)}</AlertBanner>;
  }
  if (!rows.length) {
    if (!showEmpty) return null;
    return (
      <Card title="Customer Return Receipt" subtitle="No customer returns are waiting for a receipt.">
        <Text size="sm">Post a return of units the customer already received. They wait here until this receipt puts them on hand.</Text>
      </Card>
    );
  }
  return (
    <div>
      <Card title={returnId == null ? "Customer returns waiting" : "Receive into the warehouse"} subtitle="Shipped units coming back. Receiving writes a warehouse receipt (WH-IN) and posts no journal entry.">
        <Stack gap="lg">
          {rows.map((doc) => <CustomerReturnCard key={`${doc.returnId}:${doc.lines.map((line) => line.pending).join(",")}`} doc={doc} />)}
        </Stack>
      </Card>
    </div>
  );
}

function VendorReturnCard({ doc }: { doc: PendingVendorReturn }) {
  const queryClient = useQueryClient();
  const [qty, setQty] = useState<Record<number, number>>(() => Object.fromEntries(doc.lines.map((line) => [line.lineId, line.pending])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const chosenQty = (line: PendingVendorReturnLine) => qty[line.lineId] ?? line.pending;
  const lines = doc.lines.flatMap((line) => {
    const count = chosenQty(line);
    return count >= 1 ? [{ lineId: line.lineId, qty: count }] : [];
  });
  const ship = async () => {
    if (busy || lines.length === 0) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await issueVendorReturn(doc.creditId, lines);
      toastOk(`Shipped ${result.number}`);
      await queryClient.invalidateQueries({ queryKey: pendingKey });
      await queryClient.invalidateQueries({ queryKey: ["sales-shipments"] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap="sm">
      <div>
        <Text fw={600}>{doc.number}</Text>
        <Text size="sm" c="dimmed">{doc.vendor.name} · {formatDate(doc.date)}</Text>
      </div>
      {doc.lines.map((line) => (
        <NumberInput
          key={line.lineId}
          label={`Quantity for ${line.name}`}
          description={`${line.sku} · ${line.pending} waiting`}
          value={chosenQty(line)}
          min={0}
          max={line.pending}
          allowDecimal={false}
          hideControls
          disabled={busy}
          onChange={(value) => setQty((current) => ({ ...current, [line.lineId]: wholeQty(value, line.pending) }))}
        />
      ))}
      {lines.length === 0 ? <Text size="sm" c="dimmed">Enter a quantity for at least one line.</Text> : null}
      {error ? <AlertBanner tone="error" action={null}>The return was not shipped. {error}</AlertBanner> : null}
      <Button loading={busy} disabled={lines.length === 0} onClick={() => void ship()}>Ship back</Button>
    </Stack>
  );
}

/** Posted vendor returns of received goods that still need a warehouse issue. Hidden when none are waiting, unless the issue type is selected. */
export function VendorReturnsWaiting({ enabled = true, showEmpty = false }: { enabled?: boolean; showEmpty?: boolean }) {
  const pending = usePendingReturns(enabled);
  const rows = pending.data?.vendorReturns ?? [];
  if (!enabled) return null;
  if (pending.error) {
    return <AlertBanner tone="error" action={null}>Vendor returns waiting could not be loaded. {pending.error instanceof Error ? pending.error.message : String(pending.error)}</AlertBanner>;
  }
  if (!rows.length) {
    if (!showEmpty) return null;
    return (
      <Card title="Vendor Return Issue" subtitle="No vendor returns are waiting to ship.">
        <Text size="sm">Post a vendor credit for units already received. They wait here until this issue ships them back.</Text>
      </Card>
    );
  }
  return (
    <div>
      <Card title="Vendor returns waiting" subtitle="Received goods going back to the vendor. Shipping writes a warehouse issue and posts no journal entry.">
        <Stack gap="lg">
          {rows.map((doc) => <VendorReturnCard key={`${doc.creditId}:${doc.lines.map((line) => line.pending).join(",")}`} doc={doc} />)}
        </Stack>
      </Card>
    </div>
  );
}
