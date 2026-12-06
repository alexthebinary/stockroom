import { type AllocationBasis, formatUsd, landedCost, parseUsd } from "@pi/domain";
import {
  Anchor,
  Button,
  FileButton,
  Group,
  Image,
  Modal,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IconPaperclip } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertBanner, Card, KpiCard } from "../../components/Card";
import { HoldToConfirmButton } from "../../components/kitchen/HoldToConfirmButton";
import { useFormLink } from "../../components/FormSheet";
import { StatusPill } from "../../components/StatusPill";
import { plural, formatDate, Loading, Money, PageHeader, Problem, toInputDate, toastErr, toastOk, usd } from "../../components/ui";
import { useBlurErrors } from "../../components/form";
import { PasteLinesModal, type PastedLine, type PasteItem } from "../../components/PasteLines";
import { del, get, patch, post } from "../../lib/api";
import type { Bill, Item, PurchaseOrder, Vendor } from "../../lib/types";
import { MatchPanel, type OrderMatch } from "./MatchPanel";

type Rule = { role: string; account: { code: string; name: string } };
type Payment = { id: number; number: string; direction: "OUT" | "IN"; amountCents: number; method: string; paidAt: string; status: string; actor: string };
type CreditLine = { id: number; itemId: number; qty: number; amountCents: number; received?: boolean; qtyIssued?: number };
type Credit = { id: number; number: string; kind: string; totalCents: number; date: string; memo: string | null; actor: string; lines: CreditLine[] };
/** Received units still waiting for a warehouse issue. A missing qtyIssued matches credits already shipped back. */
function unitsWaitingToShip(line: CreditLine) {
  if (!line.received) return 0;
  const issued = line.qtyIssued ?? line.qty;
  return Math.max(0, line.qty - issued);
}
type FullBill = Bill & { payments: Payment[]; credits: Credit[]; allocations: { poLineId: number; amountCents: number; inboundCents: number; onHandCents: number; soldCents: number }[]; match: OrderMatch[] | null; allocatedTo?: { orders: { id: number; number: string }[]; bills: { id: number; number: string }[] } | null };

const dollars = (cents: number) => (cents / 100).toFixed(2);
const cents = (value: string | number) => parseUsd(String(value)) ?? 0;
const PAY_METHODS = [
  { value: "ACH", label: "ACH" },
  { value: "WIRE", label: "Wire" },
  { value: "CHECK", label: "Check" },
  { value: "CARD", label: "Card" },
  { value: "BANK", label: "Bank" },
  { value: "CASH", label: "Cash" },
];
const methodLabel = (method: string) => PAY_METHODS.find((item) => item.value === method)?.label ?? method;

type PasteSource = { id: number; sku: string; name: string; barcodes?: { code: string }[] };

/** One paste row per barcode so a UPC matches as well as a SKU. */
function pasteRows(item: PasteSource): PasteItem[] {
  const codes = [...new Set((item.barcodes ?? []).map((barcode) => barcode.code.trim()).filter((code) => code !== ""))];
  if (codes.length === 0) return [{ id: item.id, sku: item.sku, name: item.name }];
  return codes.map((barcode) => ({ id: item.id, sku: item.sku, name: item.name, barcode }));
}

export function BillPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const tab = params.get("tab");
  const listUrl = tab === "unpaid" || tab === "all" || tab === "review" ? `/bills?tab=${tab}` : "/bills";
  const bill = useQuery({ queryKey: ["bill", id], queryFn: () => get<FullBill>(`/bills/${id}`) });
  if (bill.error) return <Problem error={bill.error} retry={bill.refetch} />;
  if (!bill.data) return <Loading />;
  const b = bill.data;
  if (b.status === "DRAFT" && b.kind === "INVENTORY") return <DraftInventoryBill bill={b} key={b.version} listUrl={listUrl} />;
  if (b.status === "DRAFT") return <DraftFreightBill bill={b} key={b.version} listUrl={listUrl} />;
  return <PostedBill bill={b} listUrl={listUrl} />;
}

function useRules() {
  const rules = useQuery({ queryKey: ["posting-rules"], queryFn: () => get<Rule[]>("/posting-rules") });
  return (role: string) => {
    const r = rules.data?.find((x) => x.role === role);
    return r ? `${r.account.code} ${r.account.name}` : role;
  };
}

/**
 * The review: who sent it, their invoice number, what they charged per line,
 * freight. Every change re-prices the lines on the spot with the same code
 * that posts them, so what you see is exactly what will be booked.
 */
function DraftInventoryBill({ bill, listUrl }: { bill: FullBill; listUrl: string }) {
  const formLink = useFormLink();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const account = useRules();
  const vendors = useQuery({ queryKey: ["vendors", "SUPPLIER"], queryFn: () => get<Vendor[]>("/vendors?kind=SUPPLIER") });
  const allItems = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const [pasteOpen, setPasteOpen] = useState(false);
  const [form, setForm] = useState({
    vendorId: bill.vendorId ? String(bill.vendorId) : null,
    vendorInvoiceNumber: bill.vendorInvoiceNumber ?? "",
    billDate: toInputDate(bill.billDate),
    termsDays: bill.termsDays,
    freight: dollars(bill.freightCents),
    basis: bill.allocationBasis as AllocationBasis,
    notes: bill.notes ?? "",
    attachment: typeof bill.attachment === "string" ? bill.attachment : null,
    lines: bill.lines.map((l) => ({ id: l.id, qty: l.qty, unitCost: l.unitCostCents / 100, discount: dollars(l.discountCents) })),
  });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!form.vendorId || form.termsDays !== bill.termsDays) return;
    const v = vendors.data?.find((x) => String(x.id) === form.vendorId);
    if (v && !bill.vendorId) setForm((f) => ({ ...f, termsDays: v.paymentTermsDays }));
  }, [form.vendorId, vendors.data, bill.vendorId, bill.termsDays, form.termsDays]);

  const priced = useMemo(() => {
    try {
      const active = form.lines.filter((l) => l.qty > 0);
      return landedCost(
        active.map((l) => ({ key: String(l.id), qty: l.qty, unitCostCents: cents(l.unitCost), discountCents: cents(l.discount) })),
        cents(form.freight),
        form.basis,
      );
    } catch (error) {
      return error as Error;
    }
  }, [form.lines, form.freight, form.basis]);
  const total = priced instanceof Error ? 0 : priced.reduce((s, l) => s + l.landedCents, 0);
  const due = new Date(new Date(form.billDate).getTime() + form.termsDays * 86_400_000);
  const landingNow = bill.lines.reduce((s, l) => {
    const qty = form.lines.find((x) => x.id === l.id)?.qty ?? 0;
    const p = l.poLine;
    return s + (p ? Math.min(p.qtyHeld, p.qtyBilled + qty - p.qtyLanded) : 0);
  }, 0);

  const save = async () => {
    const saved = await patch<Bill>(`/bills/${bill.id}`, {
      version: bill.version,
      vendorId: form.vendorId ? Number(form.vendorId) : null,
      vendorInvoiceNumber: form.vendorInvoiceNumber || null,
      billDate: form.billDate,
      termsDays: form.termsDays,
      freightCents: cents(form.freight),
      allocationBasis: form.basis,
      notes: form.notes || null,
      attachment: form.attachment,
      lines: form.lines.map((l) => ({ id: l.id, qty: l.qty, unitCostCents: cents(l.unitCost), discountCents: cents(l.discount) })),
    });
    return saved;
  };
  const run = async (what: "save" | "post") => {
    setBusy(true);
    try {
      const saved = await save();
      if (what === "post") {
        await post(`/bills/${bill.id}/post`, { version: saved.version });
        toastOk(`${bill.number} posted${landingNow ? ` — ${plural(landingNow, "unit")} now in stock` : ""}`);
      } else notifications.show({ message: "Saved", color: "lime.4", autoClose: 3000, role: "status" });
      await queryClient.invalidateQueries();
    } catch (error) {
      toastErr(error);
      await queryClient.invalidateQueries({ queryKey: ["bill", String(bill.id)] });
    } finally {
      setBusy(false);
    }
  };
  const discard = async () => {
    try {
      await del(`/bills/${bill.id}`);
      await queryClient.invalidateQueries();
      navigate(listUrl);
    } catch (error) {
      toastErr(error);
    }
  };
  const setLine = (id: number, patchLine: Partial<(typeof form.lines)[number]>) => setForm({ ...form, lines: form.lines.map((l) => (l.id === id ? { ...l, ...patchLine } : l)) });
  const billItemIds = useMemo(
    () => new Set(bill.lines.map((l) => l.itemId).filter((id): id is number => id != null)),
    [bill.lines],
  );
  const pasteItems = useMemo<PasteItem[]>(() => {
    const seen = new Set<number>();
    const rows: PasteItem[] = [];
    const add = (item: PasteSource) => {
      if (seen.has(item.id)) return;
      seen.add(item.id);
      rows.push(...pasteRows(item));
    };
    for (const item of allItems.data ?? []) add(item);
    for (const line of bill.lines) {
      if (line.item) add(line.item);
    }
    return rows;
  }, [allItems.data, bill.lines]);
  const applyPasted = (matched: PastedLine[]) => {
    const byItemId = new Map<number, PastedLine>();
    for (const line of matched) {
      if (billItemIds.has(line.item.id)) byItemId.set(line.item.id, line);
    }
    // The preview already says "Not on this bill: …". Stay open so that warning remains, and say why Update did nothing.
    if (byItemId.size === 0) {
      notifications.show({ message: "Nothing on this bill matched", color: "orange", autoClose: 7000 });
      return false;
    }
    const lineItemId = new Map<number, number>();
    const countByItem = new Map<number, number>();
    for (const line of bill.lines) {
      if (line.itemId == null) continue;
      lineItemId.set(line.id, line.itemId);
      countByItem.set(line.itemId, (countByItem.get(line.itemId) ?? 0) + 1);
    }
    for (const [itemId, pasted] of byItemId) {
      const count = countByItem.get(itemId) ?? 0;
      if (count > 1) notifications.show({ message: `${pasted.item.sku} is on ${count} lines; only the first was updated`, color: "orange", autoClose: 7000 });
    }
    setForm((current) => {
      const seen = new Set<number>();
      return {
        ...current,
        lines: current.lines.map((line) => {
          const itemId = lineItemId.get(line.id);
          const pasted = itemId != null ? byItemId.get(itemId) : undefined;
          if (!pasted || itemId == null || seen.has(itemId)) return line;
          seen.add(itemId);
          return {
            ...line,
            qty: pasted.qty,
            unitCost: pasted.amountCents != null ? pasted.amountCents / 100 : line.unitCost,
          };
        }),
      };
    });
  };

  return (
    <Stack gap="lg">
      <PageHeader
        back={{ to: listUrl, label: "Bills" }}
        title={`Review ${bill.number}`}
        subtitle={
          <>
            {bill.source === "SCAN" ? "Drafted from the delivery" : "Drafted from the purchase order"}
            {bill.po ? (
              <>
                {" · "}
                <Anchor component={Link} to={`/orders/${bill.poId}`} inherit>
                  {bill.po.number}
                </Anchor>
              </>
            ) : null}
          </>
        }
        action={<StatusPill status="DRAFT" />}
      />
      <div className="detail-grid">
      <div className="detail-main">

      <Card title="Vendor and invoice">
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select label="Vendor" data={(vendors.data ?? []).map((v) => ({ value: String(v.id), label: v.name }))} value={form.vendorId} onChange={(v) => setForm({ ...form, vendorId: v })} searchable required error={!form.vendorId ? "Needed to post" : undefined} />
          <TextInput label="Vendor's invoice number" value={form.vendorInvoiceNumber} onChange={(e) => setForm({ ...form, vendorInvoiceNumber: e.currentTarget.value })} required error={!form.vendorInvoiceNumber ? "Needed to post" : undefined} />
          <TextInput type="date" label="Bill date" value={form.billDate} onChange={(e) => setForm({ ...form, billDate: e.currentTarget.value })} />
          <NumberInput label="Terms (days)" value={form.termsDays} onChange={(v) => setForm({ ...form, termsDays: Number(v) || 0 })} min={0} max={365} description={`Due ${formatDate(due)}`} />
        </SimpleGrid>
        <Group mt="md">
          <FileButton accept="image/*,application/pdf" onChange={(file) => file && readFile(file).then((attachment) => setForm({ ...form, attachment }))}>
            {(props) => (
              <Button variant="light" leftSection={<IconPaperclip size={16} />} {...props}>
                {form.attachment ? "Replace the vendor's bill" : "Attach the vendor's bill"}
              </Button>
            )}
          </FileButton>
          {form.attachment?.startsWith("data:image/") ? <Image src={form.attachment} h={64} w="auto" radius="sm" alt="Attached bill" /> : form.attachment ? <span className="chip" data-tone="none">PDF attached</span> : null}
        </Group>
      </Card>

      <Card
        title="Lines"
        action={
          <Button variant="default" size="compact-md" onClick={() => setPasteOpen(true)}>
            Paste quantities
          </Button>
        }
      >
        <Stack gap="sm">
          {bill.lines.map((l) => {
            const f = form.lines.find((x) => x.id === l.id)!;
            const p = !(priced instanceof Error) ? priced.find((x) => x.key === String(l.id)) : undefined;
            return (
              <div key={l.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
                <Group justify="space-between" mb={6} wrap="nowrap">
                  <Text fw={600} truncate>
                    {l.item?.name}
                  </Text>
                  <Text size="sm" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                    {l.poLine ? `received ${l.poLine.qtyReceived} · ordered ${l.poLine.qtyOrdered}` : ""}
                  </Text>
                </Group>
                <SimpleGrid cols={{ base: 3 }} spacing="xs">
                  <NumberInput label="Qty billed" value={f.qty} min={0} onChange={(v) => setLine(l.id, { qty: Number(v) || 0 })} />
                  <NumberInput label="Unit cost $" value={f.unitCost} min={0} decimalScale={2} hideControls inputMode="decimal" onChange={(v) => setLine(l.id, { unitCost: Number(v) || 0 })} />
                  <TextInput label="Discount $" value={f.discount} inputMode="decimal" onChange={(e) => setLine(l.id, { discount: e.currentTarget.value })} />
                </SimpleGrid>
                {l.poLine && f.qty !== l.poLine.qtyReceived - l.poLine.qtyBilled ? (
                  <Text size="sm" c="var(--warn-fg)" mt={4}>
                    Billing {f.qty}, but {l.poLine.qtyReceived - l.poLine.qtyBilled} arrived unbilled. The rest stays {f.qty > l.poLine.qtyReceived - l.poLine.qtyBilled ? "inbound until it arrives" : "waiting for another bill"}.
                  </Text>
                ) : null}
                {p ? (
                  <Text size="sm" mt={4}>
                    {usd(p.goodsCents)} + {usd(p.freightCents)} freight = <b>{usd(p.landedCents)}</b> · lands at <b>{formatUsd(Math.round(p.landedUnitCents))}</b> each
                  </Text>
                ) : null}
              </div>
            );
          })}
        </Stack>
      </Card>

      {bill.match?.length ? (
        <Table.ScrollContainer minWidth={1080} type="native">
          <MatchPanel match={bill.match} current={form.lines.map((l) => ({ billLineId: l.id, qty: l.qty, unitCostCents: parseUsd(String(l.unitCost)) }))} />
        </Table.ScrollContainer>
      ) : null}

      <Card title="Freight on this bill">
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label="Shipping charged by the vendor $" value={form.freight} inputMode="decimal" onChange={(e) => setForm({ ...form, freight: e.currentTarget.value })} />
          <div>
            <Text size="sm" fw={500} mb={4}>
              Spread it by
            </Text>
            <SegmentedControl value={form.basis} onChange={(v) => setForm({ ...form, basis: v as AllocationBasis })} data={[{ value: "VALUE", label: "Line value" }, { value: "QTY", label: "Units" }]} />
          </div>
        </SimpleGrid>
        <Text size="sm" c="dimmed" mt="xs">
          A separate carrier's invoice? Post it as a <Anchor component={Link} {...formLink(`/bills/freight/new?po=${bill.poId}`)}>freight bill</Anchor> against this order instead.
        </Text>
      </Card>

      <Card title="What will be booked">
        {priced instanceof Error ? (
          <AlertBanner tone="error" action={null}>{priced.message}</AlertBanner>
        ) : (
          <Table>
            <Table.Tbody>
              <Table.Tr>
                <Table.Td>Dr {account("inventoryInbound")}</Table.Td>
                <Table.Td ta="right">
                  <Money cents={total} />
                </Table.Td>
              </Table.Tr>
              <Table.Tr>
                <Table.Td>Cr {account("payable")}</Table.Td>
                <Table.Td ta="right">
                  <Money cents={total} />
                </Table.Td>
              </Table.Tr>
            </Table.Tbody>
          </Table>
        )}
        {landingNow > 0 ? (
          <Text size="sm" mt="xs">
            Then {plural(landingNow, "unit")} waiting at the dock {landingNow === 1 ? "lands" : "land"}: Dr {account("inventoryOnHand")} / Cr {account("inventoryInbound")}.
          </Text>
        ) : null}
      </Card>

      <Group justify="space-between">
        <Button variant="subtle" color="red" onClick={discard}>
          Discard draft
        </Button>
        <Button variant="default" onClick={() => run("save")} loading={busy}>
          Save for later
        </Button>
      </Group>

      </div>
      <aside className="detail-aside draft-aside no-print" aria-label="Total and posting">
        <KpiCard label="Total" value={usd(total)} figure={total} />
        <HoldToConfirmButton onConfirm={() => run("post")} busy={busy} disabled={!form.vendorId || !form.vendorInvoiceNumber || priced instanceof Error || total <= 0} confirmed="Posting…">
          Hold to post bill
        </HoldToConfirmButton>
      </aside>
      </div>
      <PasteLinesModal
        opened={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="Paste quantities"
        kind="cost"
        items={pasteItems}
        applyLabel="Update lines"
        onApply={applyPasted}
        describe={(line) => [
          {
            label: "Bill",
            value: billItemIds.has(line.item.id) ? "On this bill" : `Not on this bill: ${line.sku}`,
          },
        ]}
      />
    </Stack>
  );
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** A carrier's bill: freight-in spread over the orders it carried, or freight-out as an expense. */
function DraftFreightBill({ bill, listUrl }: { bill: FullBill; listUrl: string }) {
  const queryClient = useQueryClient();
  const carriers = useQuery({ queryKey: ["vendors"], queryFn: () => get<Vendor[]>("/vendors") });
  const orders = useQuery({ queryKey: ["orders", "ALL"], queryFn: () => get<PurchaseOrder[]>("/purchase-orders?lifecycle=ALL") });
  const [form, setForm] = useState({
    vendorId: bill.vendorId ? String(bill.vendorId) : null,
    invoice: bill.vendorInvoiceNumber ?? "",
    amount: dollars(bill.totalCents),
    targets: bill.targetPoIds.map(String),
    basis: bill.allocationBasis as AllocationBasis,
    billDate: toInputDate(bill.billDate),
  });
  const preview = useQuery({ queryKey: ["freight-preview", bill.id, bill.version], queryFn: () => get<{ poLineId: number; amountCents: number; item: { name: string } }[]>(`/bills/${bill.id}/freight-preview`), enabled: bill.kind === "FREIGHT_IN" });
  const [busy, setBusy] = useState(false);
  const run = async (what: "save" | "post") => {
    setBusy(true);
    try {
      const saved = await patch<Bill>(`/bills/${bill.id}`, {
        version: bill.version,
        vendorId: form.vendorId ? Number(form.vendorId) : null,
        vendorInvoiceNumber: form.invoice || null,
        billDate: form.billDate,
        allocationBasis: form.basis,
        targetPoIds: form.targets.map(Number),
        lines: [{ id: bill.lines[0]!.id, amountCents: cents(form.amount) }],
      });
      if (what === "post") {
        await post(`/bills/${bill.id}/post`, { version: saved.version });
        toastOk(`${bill.number} posted`);
      }
      await queryClient.invalidateQueries();
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap="lg">
      <PageHeader back={{ to: listUrl, label: "Bills" }} title={`${bill.kind === "FREIGHT_IN" ? "Freight-in" : "Freight-out"} ${bill.number}`} subtitle={bill.kind === "FREIGHT_IN" ? "Adds to the cost of stock." : "Records a customer shipping expense."} action={<StatusPill status="DRAFT" />} />
      <div className="pi-kpis">
        <KpiCard label="Amount" value={usd(cents(form.amount))} figure={cents(form.amount)} />
      </div>
      <Card title="Carrier invoice">
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select label="Carrier" data={(carriers.data ?? []).map((v) => ({ value: String(v.id), label: v.name }))} value={form.vendorId} onChange={(v) => setForm({ ...form, vendorId: v })} searchable />
          <TextInput label="Carrier's invoice number" value={form.invoice} onChange={(e) => setForm({ ...form, invoice: e.currentTarget.value })} />
          <TextInput label="Amount $" value={form.amount} inputMode="decimal" onChange={(e) => setForm({ ...form, amount: e.currentTarget.value })} />
          <TextInput type="date" label="Bill date" value={form.billDate} onChange={(e) => setForm({ ...form, billDate: e.currentTarget.value })} />
        </SimpleGrid>
        {bill.kind === "FREIGHT_IN" ? (
          <Stack mt="md">
            <MultiSelect label="Orders this freight brought in" data={(orders.data ?? []).filter((o) => o.lifecycle !== "CANCELED").map((o) => ({ value: String(o.id), label: `${o.number} · ${o.vendor?.name ?? "vendor not set"}` }))} value={form.targets} onChange={(targets) => setForm({ ...form, targets })} searchable />
            <SegmentedControl value={form.basis} onChange={(v) => setForm({ ...form, basis: v as AllocationBasis })} data={[{ value: "VALUE", label: "Spread by line value" }, { value: "QTY", label: "Spread by units" }]} />
          </Stack>
        ) : null}
      </Card>
      {bill.kind === "FREIGHT_IN" && preview.data?.length ? (
        <Card title="Spread (as last saved)">
          {preview.data.map((p) => (
            <Group key={p.poLineId} justify="space-between">
              <Text>{p.item.name}</Text>
              <Money cents={p.amountCents} />
            </Group>
          ))}
          <Text size="sm" c="dimmed" mt="xs">
            Each share goes to the units not yet arrived, the units still on the shelf (their average cost rises), or — for units already gone — cost of goods sold.
          </Text>
        </Card>
      ) : null}
      <Group justify="flex-end">
        <Button variant="default" onClick={() => run("save")} loading={busy}>
          Save
        </Button>
        <HoldToConfirmButton onConfirm={() => run("post")} busy={busy} disabled={!form.vendorId || !form.invoice || cents(form.amount) <= 0 || (bill.kind === "FREIGHT_IN" && form.targets.length === 0)} confirmed="Posting…">
          Hold to post
        </HoldToConfirmButton>
      </Group>
    </Stack>
  );
}

export function NewFreightBill() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const carriers = useQuery({ queryKey: ["vendors", "CARRIER"], queryFn: () => get<Vendor[]>("/vendors?kind=CARRIER") });
  const orders = useQuery({ queryKey: ["orders", "ALL"], queryFn: () => get<PurchaseOrder[]>("/purchase-orders?lifecycle=ALL") });
  const [kind, setKind] = useState("FREIGHT_IN");
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  // Opened from a bill, the order is already known; from the Bills desk, pick it here.
  const [targets, setTargets] = useState<string[]>(params.get("po") ? [params.get("po")!] : []);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const form = useBlurErrors();
  const inbound = kind === "FREIGHT_IN";
  const amountCents = cents(amount);
  const valid = Boolean(vendorId) && amountCents > 0 && (!inbound || targets.length > 0);
  const create = async () => {
    if (busy || !form.submit(valid)) return;
    setBusy(true);
    setFailed("");
    try {
      const bill = await post<Bill>("/freight-bills", { kind, vendorId: Number(vendorId), amountCents: cents(amount), targetPoIds: inbound ? targets.map(Number) : [] });
      navigate(`/bills/${bill.id}`, { replace: true });
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void create(); }}>
    <Stack maw={520}>
      <SegmentedControl value={kind} onChange={setKind} data={[{ value: "FREIGHT_IN", label: "Bringing stock in" }, { value: "FREIGHT_OUT", label: "Shipping to customers" }]} />
      <Select
        label="Carrier" withAsterisk
        placeholder={carriers.isLoading ? "Loading…" : "Choose a carrier"}
        disabled={carriers.isLoading}
        data={(carriers.data ?? []).map((v) => ({ value: String(v.id), label: v.name }))}
        value={vendorId} onChange={setVendorId} searchable
        description="Carriers are vendors of the carrier kind (Settings → Vendors)."
        onBlur={form.blur("carrier")}
        error={form.show("carrier", vendorId ? null : "Choose the carrier that sent this invoice.")}
      />
      <TextInput
        label="Amount $" withAsterisk value={amount} onChange={(e) => setAmount(e.currentTarget.value)} inputMode="decimal"
        onBlur={form.blur("amount")}
        error={form.show("amount", amountCents > 0 ? null : "Enter an amount above $0.00.")}
      />
      {inbound ? (
        <MultiSelect
          label="Orders this freight brought in" withAsterisk
          description="Its cost is spread over these orders' items as landed cost."
          placeholder={orders.isLoading ? "Loading…" : targets.length ? undefined : "Pick one or more purchase orders"}
          disabled={orders.isLoading}
          data={(orders.data ?? []).filter((o) => o.lifecycle !== "CANCELED").map((o) => ({ value: String(o.id), label: `${o.number} · ${o.vendor?.name ?? "vendor not set"}` }))}
          value={targets}
          onChange={setTargets}
          searchable
          nothingFoundMessage="No purchase orders yet: receive a delivery first."
          onBlur={form.blur("orders")}
          error={form.show("orders", targets.length > 0 ? null : "Choose the orders this freight brought in.")}
        />
      ) : null}
      {failed ? (
        <AlertBanner tone="error" action={null}>
          The freight bill was not created. {failed} Nothing was saved; fix it and press Continue again.
        </AlertBanner>
      ) : null}
      <Button type="submit" loading={busy}>
        Continue
      </Button>
    </Stack>
    </form>
  );
}

/** A posted bill: what it cost, what's paid, what's open — and the actions that follow. */
function PostedBill({ bill, listUrl }: { bill: FullBill; listUrl: string }) {
  const queryClient = useQueryClient();
  const journal = useQuery({ queryKey: ["journal", bill.id], queryFn: () => get<{ id: number; number: string; event: string; date: string; lines: { side: string; amountCents: number; account: { code: string; name: string } }[] }[]>(`/journal?sourceType=BILL&sourceId=${bill.id}`) });
  const [params] = useSearchParams();
  const open = bill.openCents ?? 0;
  const [modal, setModal] = useState<"pay" | "refund" | "credit" | null>(() =>
    params.get("action") === "pay" && bill.status === "POSTED" && open > 0 ? "pay" : null);
  const [voiding, setVoiding] = useState(() =>
    params.get("action") === "void" && bill.status === "POSTED" && bill.paidCents === 0 && bill.creditedCents === 0);
  const toReceive = [...new Map(bill.lines.flatMap((l) => (l.poLine ? [[l.poLine.id, l.poLine] as const] : []))).values()].reduce((s, p) => s + Math.max(0, p.qtyOrdered - p.qtyReceived), 0);
  const overdue = bill.status === "POSTED" && open > 0 && bill.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10);
  const relatedOrders = (bill.allocatedTo?.orders ?? []).filter((order) => order.id !== bill.po?.id);
  const relatedBills = bill.allocatedTo?.bills ?? [];
  const hasRelated = Boolean(bill.po) || relatedOrders.length + relatedBills.length > 0;
  const refresh = () => queryClient.invalidateQueries();
  const act = async (fn: () => Promise<unknown>, message: string) => {
    try {
      await fn();
      toastOk(message);
      setModal(null);
      refresh();
      return null;
    } catch (error) {
      toastErr(error);
      return error;
    }
  };
  return (
    <Stack gap="lg">
      <PageHeader
        back={{ to: listUrl, label: "Bills" }}
        title={bill.number}
        subtitle={`Due ${formatDate(bill.dueDate)}`}
        action={<StatusPill status={bill.status} />}
      />
      <Text size="sm" c="dimmed">{bill.vendor?.name} · Invoice {bill.vendorInvoiceNumber ?? "—"} · Billed {formatDate(bill.billDate)}</Text>
      <div className="pi-kpis">
        <KpiCard label="Total" value={usd(bill.totalCents)} figure={bill.totalCents} />
        <KpiCard label="Paid" value={usd(bill.paidCents)} figure={bill.paidCents} />
        {bill.creditedCents !== 0 ? <KpiCard label="Credited" value={usd(bill.creditedCents)} figure={bill.creditedCents} /> : null}
        <KpiCard label={open < 0 ? "Vendor owes us" : "Open"} value={<span className={open === 0 && bill.status === "POSTED" ? "rule-in" : undefined}>{usd(Math.abs(open))}</span>} figure={open > 0 ? open : undefined} tone={overdue ? "warn" : undefined} />
      </div>
      {bill.status === "POSTED" && bill.kind === "INVENTORY" && bill.poId && toReceive > 0 ? (
        <AlertBanner action={<Button component={Link} to={`/receive?po=${bill.poId}`} variant="default">Receive these</Button>}>
          {plural(toReceive, "unit")} from this bill {toReceive === 1 ? "hasn't" : "haven't"} arrived yet. When the delivery shows up, receive it against {bill.po?.number ?? "its order"}. Stock goes on hand at the billed cost.
        </AlertBanner>
      ) : null}
      {bill.status === "POSTED" ? (
        <Group>
          {open > 0 ? <Button onClick={() => setModal("pay")}>Record payment</Button> : null}
          {open < 0 ? <Button onClick={() => setModal("refund")}>Record vendor refund</Button> : null}
          {bill.kind === "INVENTORY" ? (
            <Button variant="light" onClick={() => setModal("credit")}>
              Vendor credit
            </Button>
          ) : null}
          <Button variant="subtle" color="red" onClick={() => setVoiding((v) => !v)}>
            Void…
          </Button>
        </Group>
      ) : null}
      {voiding && bill.status === "POSTED" ? (
        <Card title={`Void ${bill.number}`}>
          <Text size="sm" mb="sm" maw="68ch">
            Voiding reverses the bill's entry. Stock it brought in goes back to "awaiting a bill" and a fresh draft is made for it. Not possible once it's paid, credited, or its stock has been used — use a vendor credit then.
          </Text>
          <HoldToConfirmButton tone="danger" duration={1400} onConfirm={() => act(() => post(`/bills/${bill.id}/void`), `${bill.number} voided`)} confirmed="Voiding…">
            Hold to void {bill.number}
          </HoldToConfirmButton>
        </Card>
      ) : null}
      <Card title="Lines">
        <Table.ScrollContainer minWidth={520}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Item</Table.Th>
                <Table.Th ta="right">Qty</Table.Th>
                <Table.Th ta="right">Unit</Table.Th>
                <Table.Th ta="right">Freight</Table.Th>
                <Table.Th ta="right">Landed</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {bill.lines.map((l) => (
                <Table.Tr key={l.id}>
                  <Table.Td>{l.item?.name ?? l.description}</Table.Td>
                  <Table.Td ta="right">{l.qty || ""}</Table.Td>
                  <Table.Td ta="right">{l.qty ? usd(l.unitCostCents) : ""}</Table.Td>
                  <Table.Td ta="right">{l.qty ? usd(l.freightCents) : ""}</Table.Td>
                  <Table.Td ta="right">{usd(l.qty ? l.landedCents : l.amountCents)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Card>

      {hasRelated ? (
        <Card title="Related documents">
          <Stack gap="xs">
            {bill.po ? (
              <Anchor component={Link} to={`/orders/${bill.po.id}`}>Purchase order {bill.po.number}</Anchor>
            ) : null}
            {relatedOrders.map((order) => (
              <Anchor key={`po-${order.id}`} component={Link} to={`/orders/${order.id}`}>Allocated to {order.number}</Anchor>
            ))}
            {relatedBills.map((related) => (
              <Anchor key={`bill-${related.id}`} component={Link} to={`/bills/${related.id}`}>Allocated to {related.number}</Anchor>
            ))}
          </Stack>
        </Card>
      ) : null}

      {bill.status === "POSTED" && bill.match?.length ? (
        <Table.ScrollContainer minWidth={1080} type="native">
          <MatchPanel match={bill.match} />
        </Table.ScrollContainer>
      ) : null}

      {bill.payments.length || bill.credits.length ? (
        <Card title="Payments and credits">
          <Table.ScrollContainer minWidth={560}>
            <Table withRowBorders={false} verticalSpacing={4}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Transaction</Table.Th>
                  <Table.Th ta="right">Quantity</Table.Th>
                  <Table.Th ta="right">Unit cost</Table.Th>
                  <Table.Th ta="right">Amount</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {bill.payments.map((p) => (
                  <Table.Tr key={p.id}>
                    <Table.Td td={p.status === "VOID" ? "line-through" : undefined}>
                      {p.number} · {p.direction === "OUT" ? "paid" : "refund received"} {formatDate(p.paidAt)} · {methodLabel(p.method)} · {p.actor}
                    </Table.Td>
                    <Table.Td ta="right" c="dimmed">
                      {"\u2014"}
                    </Table.Td>
                    <Table.Td ta="right" c="dimmed">
                      {"\u2014"}
                    </Table.Td>
                    <Table.Td ta="right">
                      <Money cents={p.amountCents} />
                    </Table.Td>
                    <Table.Td ta="right">
                      {p.status === "POSTED" ? (
                        <Button size="compact-xs" variant="subtle" color="red" onClick={() => act(() => post(`/payments/${p.id}/void`), `${p.number} voided`)}>
                          Void
                        </Button>
                      ) : null}
                    </Table.Td>
                  </Table.Tr>
                ))}
                {bill.credits.map((c) => {
                  const returned = c.lines.filter((l) => l.qty > 0);
                  const heading = (
                    <>
                      {c.number} · {c.kind === "RETURN" ? "return" : "price discount"} {formatDate(c.date)} · {c.actor}
                      {c.memo ? ` · ${c.memo}` : ""}
                    </>
                  );
                  if (returned.length === 0) {
                    return (
                      <Table.Tr key={c.id}>
                        <Table.Td>{heading}</Table.Td>
                        <Table.Td ta="right" c="dimmed">
                          {"\u2014"}
                        </Table.Td>
                        <Table.Td ta="right" c="dimmed">
                          {"\u2014"}
                        </Table.Td>
                        <Table.Td ta="right">
                          <Money cents={c.totalCents} />
                        </Table.Td>
                        <Table.Td />
                      </Table.Tr>
                    );
                  }
                  return returned.map((l, i) => {
                    const waiting = unitsWaitingToShip(l);
                    return (
                    <Table.Tr key={`${c.id}-${l.id}`}>
                      <Table.Td>
                        {i === 0 ? heading : null}
                        <Text size="xs" c="dimmed">
                          {bill.lines.find((bl) => bl.itemId === l.itemId)?.item?.name ?? `Item ${l.itemId}`}
                        </Text>
                        {waiting > 0 ? <Text size="xs">Waiting to ship back: {waiting}</Text> : null}
                      </Table.Td>
                      <Table.Td ta="right">{l.qty}</Table.Td>
                      <Table.Td ta="right">{usd(Math.round(l.amountCents / l.qty))}</Table.Td>
                      <Table.Td ta="right">
                        <Money cents={l.amountCents} />
                      </Table.Td>
                      <Table.Td />
                    </Table.Tr>
                    );
                  });
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      ) : null}

      <Card title="In the ledger">
        {(journal.data ?? []).map((e) => (
          <Stack key={e.id} gap={2} mb="sm">
            <Text size="sm" c="dimmed">
              {e.number} · {formatDate(e.date)}
            </Text>
            {e.lines.map((l, i) => (
              <Group key={i} justify="space-between" pl={l.side === "CREDIT" ? "lg" : 0}>
                <Text size="sm">
                  {l.side === "DEBIT" ? "Dr" : "Cr"} {l.account.code} {l.account.name}
                </Text>
                <Text size="sm">
                  <Money cents={l.amountCents} />
                </Text>
              </Group>
            ))}
          </Stack>
        ))}
      </Card>

      <PayModal opened={modal === "pay" || modal === "refund"} refund={modal === "refund"} max={Math.abs(open)} onClose={() => setModal(null)} onSave={(body) => act(() => post(`/bills/${bill.id}/${modal === "refund" ? "refunds" : "payments"}`, body), modal === "refund" ? "Refund recorded" : "Payment recorded")} />
      <CreditModal opened={modal === "credit"} bill={bill} onClose={() => setModal(null)} onSave={(body) => act(() => post(`/bills/${bill.id}/credits`, body), "Vendor credit posted")} />
    </Stack>
  );
}

function PayModal({ opened, refund, max, onClose, onSave }: { opened: boolean; refund: boolean; max: number; onClose: () => void; onSave: (body: unknown) => Promise<unknown> }) {
  const [amount, setAmount] = useState(dollars(max));
  const [method, setMethod] = useState<string | null>("ACH");
  const [paidAt, setPaidAt] = useState(toInputDate(new Date()));
  const [actionId, setActionId] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState("");
  const errors = useBlurErrors();
  const submitting = useRef(false);
  const amountCents = cents(amount);
  const amountOk = amountCents > 0 && amountCents <= max;
  const valid = amountOk && Boolean(method) && Boolean(paidAt);
  useEffect(() => {
    if (!opened) return;
    setActionId(crypto.randomUUID());
    setFailed("");
    errors.reset();
  }, [opened]);
  useEffect(() => setAmount(dollars(max)), [max, opened]);
  const save = async () => {
    if (submitting.current || !errors.submit(valid)) return;
    submitting.current = true;
    setPending(true);
    setFailed("");
    try {
      const error = await onSave({ actionId, amountCents: cents(amount), method, paidAt });
      if (error) setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };
  const amountError = refund
    ? `Enter an amount above $0.00, up to the ${usd(max)} the vendor owes.`
    : `Enter an amount above $0.00, up to the ${usd(max)} still owed.`;
  return (
    <Modal opened={opened} onClose={() => { if (!submitting.current) onClose(); }} title={refund ? "Vendor refund received" : "Pay this bill"}>
      <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Stack>
        <TextInput
          label="Amount $" withAsterisk disabled={pending} value={amount} onChange={(e) => setAmount(e.currentTarget.value)} inputMode="decimal"
          description={`Up to ${usd(max)}`}
          onBlur={errors.blur("amount")}
          error={errors.show("amount", amountOk ? null : amountError)}
        />
        <Select
          label="Method" withAsterisk disabled={pending} allowDeselect={false}
          data={PAY_METHODS} value={method} onChange={setMethod}
          onBlur={errors.blur("method")}
          error={errors.show("method", method ? null : refund ? "Choose how the refund arrived." : "Choose how this was paid.")}
        />
        <TextInput
          type="date" label="Date" withAsterisk disabled={pending} value={paidAt} onChange={(e) => setPaidAt(e.currentTarget.value)}
          onBlur={errors.blur("date")}
          error={errors.show("date", paidAt ? null : refund ? "Enter the date this refund arrived." : "Enter the date this was paid.")}
        />
        {failed ? (
          <AlertBanner tone="error" action={null}>
            {refund ? "The refund was not recorded." : "The payment was not recorded."} {failed} Nothing was saved; fix it and press {refund ? "Record refund" : "Record payment"} again.
          </AlertBanner>
        ) : null}
        <Button type="submit" loading={pending}>
          {refund ? "Record refund" : "Record payment"}
        </Button>
      </Stack>
      </form>
    </Modal>
  );
}

function CreditModal({ opened, bill, onClose, onSave }: { opened: boolean; bill: FullBill; onClose: () => void; onSave: (body: unknown) => Promise<unknown> }) {
  const [kind, setKind] = useState("RETURN");
  const [lineId, setLineId] = useState<string | null>(bill.lines[0] ? String(bill.lines[0].id) : null);
  const [qty, setQty] = useState(1);
  const [amount, setAmount] = useState("");
  const [received, setReceived] = useState(true);
  const [serials, setSerials] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const errors = useBlurErrors();
  const submitting = useRef(false);
  const line = bill.lines.find((l) => String(l.id) === lineId);
  const suggested = line && line.qty ? Math.round((line.landedCents * qty) / line.qty) : 0;
  const amountOk = kind !== "PRICE_ALLOWANCE" || cents(amount) > 0;
  const valid = Boolean(lineId) && amountOk;
  useEffect(() => {
    if (!opened) return;
    setFailed("");
    errors.reset();
  }, [opened]);
  const save = async () => {
    if (submitting.current || !errors.submit(valid)) return;
    submitting.current = true;
    setBusy(true);
    setFailed("");
    try {
      const error = await onSave({
        kind,
        lines: [
          {
            billLineId: Number(lineId),
            qty: kind === "RETURN" ? qty : 0,
            amountCents: amount ? cents(amount) : kind === "RETURN" ? undefined : 0,
            received,
            serials: serials ? serials.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
          },
        ],
      });
      if (error) setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal opened={opened} onClose={() => { if (!submitting.current) onClose(); }} title="Vendor credit">
      <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Stack>
        <SegmentedControl value={kind} onChange={setKind} data={[{ value: "RETURN", label: "Return units" }, { value: "PRICE_ALLOWANCE", label: "Price discount" }]} />
        <Select
          label="Line" withAsterisk disabled={busy}
          data={bill.lines.map((l) => ({ value: String(l.id), label: `${l.item?.name} · ${l.qty} @ ${usd(l.unitCostCents)}` }))}
          value={lineId} onChange={setLineId}
          onBlur={errors.blur("line")}
          error={errors.show("line", lineId ? null : "Choose the line this credit applies to.")}
        />
        {kind === "RETURN" ? (
          <>
            <NumberInput label="Units" withAsterisk disabled={busy} value={qty} onChange={(v) => setQty(Number(v) || 1)} min={1} hideControls inputMode="numeric" />
            <Switch checked={received} disabled={busy} onChange={(e) => setReceived(e.currentTarget.checked)} label={received ? "Units we have, going back to the vendor" : "Billed units that never arrived"} />
            {received && line?.item?.trackingMode === "SERIAL" ? <TextInput label="Serials going back" description="Comma-separated" disabled={busy} value={serials} onChange={(e) => setSerials(e.currentTarget.value)} /> : null}
          </>
        ) : null}
        <TextInput
          label="Credit amount $" withAsterisk={kind === "PRICE_ALLOWANCE"} disabled={busy}
          value={amount} placeholder={kind === "RETURN" ? dollars(suggested) : ""} onChange={(e) => setAmount(e.currentTarget.value)} inputMode="decimal"
          description={kind === "RETURN" ? "Blank = what those units cost on this bill" : "How much the vendor took off"}
          onBlur={errors.blur("amount")}
          error={errors.show("amount", amountOk ? null : "Enter the discount, above $0.00.")}
        />
        {failed ? (
          <AlertBanner tone="error" action={null}>
            The credit was not posted. {failed} Nothing was saved; fix it and press Post credit again.
          </AlertBanner>
        ) : null}
        <Button type="submit" loading={busy}>
          Post credit
        </Button>
      </Stack>
      </form>
    </Modal>
  );
}
