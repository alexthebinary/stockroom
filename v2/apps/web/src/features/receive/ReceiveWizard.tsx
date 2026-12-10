import { barcodeKey, parseGs1 } from "@pi/domain";
import {
  ActionIcon,
  Anchor,
  Button,
  Group,
  Loader,
  Modal,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLiveQuery } from "dexie-react-hooks";
import { IconAlertTriangle, IconArrowRight, IconBarcode, IconCheck, IconCloudOff, IconFileText, IconMinus, IconPlus } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertBanner, Card } from "../../components/Card";
import { type PrinterStage, ReceiptPrinter } from "../../components/kitchen/ReceiptPrinter";
import { TactileButton } from "../../components/kitchen/TactileButton";
import { Ruled, RuledRow } from "../../components/Ruled";
import { StatusPill } from "../../components/StatusPill";
import { usePhone } from "../../lib/phone";
import { useProfile } from "../../lib/profile";
import type { Setup } from "../../lib/types";
import { PageHeader, plural, Problem, toastErr } from "../../components/ui";
import { ApiError, get, patch, post } from "../../lib/api";
import type { Item, Vendor, Warehouse } from "../../lib/types";
import { defaultReceiptType, offerablePurchaseOrders, RECEIPT_TYPE_LABEL, type ReceiptType } from "../../lib/bins";
import { type ScanFeedback, Scanner } from "../scan/Scanner";
import { enqueue, eventsFor, flush, forget, receiptLines, recalled, remember, type QueuedEvent } from "./outbox";
import { CustomerReturnsWaiting, usePendingReturns } from "./ReturnWaiting";

type ExpectedLine = { id: number; itemId: number; item: Item; outstanding: number; qtyBilled?: number; qtyReceived?: number; qtyOrdered?: number; billedNotReceived?: number };
type ExpectedOrder = { id: number; number: string; warehouseId: number | null; billingStatus?: string; vendor: Vendor | null; lines: ExpectedLine[] };
type Expected = ExpectedOrder[];
type Session = { id: number; clientId: string; warehouseId: number; vendorId: number | null; poId: number | null; status: string };
type Result = { poIds: number[]; receiptIds: number[]; receiptNumbers: string[]; draftBillIds: number[]; landedUnits: number; heldUnits: number; unknown: { code: string | null; name: string | null; qty: number }[] };
type SlipRead = {
  available: boolean;
  ok?: boolean;
  message?: string;
  vendor: Vendor | null;
  po: { id: number; number: string } | null;
  slip: { documentNumber: string | null };
  lines: { itemId: number | null; item: Item | null; description: string; quantity: number; unitPriceCents: number | null; serials: string[] }[];
};

const lastWarehouse = () => {
  try {
    return Number(localStorage.getItem("pi.warehouse")) || null;
  } catch {
    return null;
  }
};

/**
 * The clerk's job, one question per screen: where are you, who is it from,
 * scan it, check it, done. Works one-handed with gloves (big targets), keeps
 * scanning with no signal, and never asks the clerk an accounting question.
 */
export function ReceiveWizard() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // /receive?po=N (from a bill or the To receive report): that order is offered first.
  const [params] = useSearchParams();
  const wantedPo = Number(params.get("po")) || null;
  const resume = recalled();
  const [step, setStep] = useState(resume?.step ?? 0);
  const [sessionId, setSessionId] = useState<number | null>(resume?.sessionId ?? null);
  const [warehouseId, setWarehouseId] = useState<number | null>(lastWarehouse());
  const [result, setResult] = useState<{ result: Result; lines: Line[] } | null>(null);
  const [pickedType, setPickedType] = useState<ReceiptType | null>(null);
  const session = useQuery({ queryKey: ["session", sessionId], queryFn: () => get<Session>(`/scan-sessions/${sessionId}`), enabled: sessionId != null });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const expectedAll = useQuery({
    queryKey: ["expected", "offerable", warehouseId ?? "all"],
    queryFn: () => get<Expected>(warehouseId ? `/receiving/expected?warehouseId=${warehouseId}` : "/receiving/expected"),
    enabled: step < 2,
  });
  const pendingReturns = usePendingReturns(step < 2);
  const typesReady = expectedAll.isFetched && pendingReturns.isFetched;
  const poPending = offerablePurchaseOrders(expectedAll.data ?? []).length > 0;
  const returnPending = (pendingReturns.data?.customerReturns.length ?? 0) > 0;
  const receiptType = pickedType ?? (typesReady ? defaultReceiptType(poPending, returnPending) : "PO_RECEIPT");

  useEffect(() => {
    if (sessionId) remember({ sessionId, step });
  }, [sessionId, step]);
  // One warehouse: nothing to ask, so open on the orders (feedback #7: the
  // first screen showed a lone warehouse card and no orders). This also
  // replaces a remembered warehouse that no longer exists.
  const onlyWarehouse = warehouses.data?.length === 1 ? warehouses.data[0]!.id : null;
  // Only before a delivery starts: a resumed session keeps its own warehouse.
  useEffect(() => {
    if (onlyWarehouse == null || step > 1) return;
    if (warehouseId !== onlyWarehouse) setWarehouseId(onlyWarehouse);
    if (step === 0) setStep(1);
  }, [onlyWarehouse, warehouseId, step]);
  useEffect(() => {
    if (session.data && session.data.status !== "OPEN" && step < 4) {
      remember(null);
      setSessionId(null);
      setStep(0);
    }
  }, [session.data, step]);

  const start = async (who: { vendorId?: number | null; poId?: number | null }) => {
    try {
      const created = await post<Session>("/scan-sessions", { clientId: crypto.randomUUID(), warehouseId, ...who });
      setSessionId(created.id);
      setStep(2);
    } catch (error) {
      toastErr(error);
    }
  };

  const finishOver = () => {
    remember(null);
    setSessionId(null);
    setResult(null);
    setStep(0);
    queryClient.invalidateQueries();
  };

  return (
    <div className="pi-pilot">
      <PageHeader
        title="Receive a delivery"
        subtitle="A delivery has arrived: count it against its order."
        action={<StatusPill status="OPEN" label={`Step ${Math.min(step + 1, 5)} of 5`} />}
      />
      <Stack gap="md" style={{ maxWidth: 720, marginInline: "auto" }}>
        {warehouses.error ? <Problem error={warehouses.error} retry={() => warehouses.refetch()} /> : null}
        <Progress aria-label={`Step ${Math.min(step + 1, 5)} of 5`} value={(Math.min(step + 1, 5) / 5) * 100} color="lime.4" size="md" />
        {step < 2 ? (
          <SegmentedControl
            fullWidth
            aria-label="Receipt type"
            value={receiptType}
            onChange={(value) => setPickedType(value as ReceiptType)}
            data={(Object.keys(RECEIPT_TYPE_LABEL) as ReceiptType[]).map((value) => ({ value, label: RECEIPT_TYPE_LABEL[value] }))}
            style={{ minHeight: 48 }}
          />
        ) : null}
        {step < 2 && receiptType === "CUSTOMER_RETURN_RECEIPT" ? <CustomerReturnsWaiting showEmpty /> : null}
        {step === 0 && receiptType === "PO_RECEIPT" && warehouses.data && onlyWarehouse == null && (
          <WhereStep
            warehouses={warehouses.data ?? []}
            value={warehouseId}
            onPick={(id) => {
              setWarehouseId(id);
              try {
                localStorage.setItem("pi.warehouse", String(id));
              } catch {
                // fine
              }
              setStep(1);
            }}
          />
        )}
        {step === 1 && receiptType === "PO_RECEIPT" && warehouseId && <WhoStep warehouseId={warehouseId} wantedPo={wantedPo} onStart={start} onBack={onlyWarehouse == null ? () => setStep(0) : undefined} />}
        {step >= 2 && step <= 3 && session.data && (
          <ScanAndCheck
            session={session.data}
            step={step}
            onStep={setStep}
            onDone={(r, lines) => {
              setResult({ result: r, lines });
              setStep(4);
              remember(null);
            }}
            onAbandon={async () => {
              await post(`/scan-sessions/${session.data!.id}/abandon`).catch(() => {});
              await forget(session.data!.id);
              finishOver();
            }}
          />
        )}
        {step === 4 && result && <DoneStep result={result.result} lines={result.lines} warehouseName={warehouses.data?.find((w) => w.id === (session.data?.warehouseId ?? warehouseId))?.name ?? ""} onAnother={finishOver} onHome={() => navigate("/")} />}
      </Stack>
    </div>
  );
}

function WhereStep({ warehouses, value, onPick }: { warehouses: Warehouse[]; value: number | null; onPick: (id: number) => void }) {
  const phone = usePhone();
  const expected = useQuery({ queryKey: ["expected", "all"], queryFn: () => get<Expected>("/receiving/expected") });
  const ordersAt = (id: number) => (expected.data ? offerablePurchaseOrders(expected.data.filter((po) => po.warehouseId === id)).length : undefined);
  const metaText = (w: Warehouse) => {
    const count = ordersAt(w.id);
    return `${w.code}${count != null ? ` · ${count ? `${plural(count, "order")} expected` : "no orders expected"}` : ""}`;
  };
  return (
    <Card title="Where is it arriving?" subtitle="Choose the warehouse receiving this delivery.">
      {warehouses.length === 0 ? (
        <AlertBanner tone="warn" action={null}>
          No warehouses yet. An admin adds them under Settings.
        </AlertBanner>
      ) : phone ? (
        <Ruled label="Warehouses">
          {warehouses.map((w) => (
            <UnstyledButton key={w.id} className="ruled-row" onClick={() => onPick(w.id)} style={{ width: "100%", textAlign: "left", minHeight: 76 }}>
              <div style={{ minWidth: 0 }}>
                <div className="ruled-row-title">{w.name}</div>
                <div className="ruled-row-meta">{metaText(w)}</div>
              </div>
              <div className="ruled-row-aside">
                {w.id === value ? <StatusPill status="RECEIVED" label="Selected" /> : <IconArrowRight size={16} aria-hidden="true" />}
              </div>
            </UnstyledButton>
          ))}
        </Ruled>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          {warehouses.map((w) => (
            <UnstyledButton
              key={w.id}
              onClick={() => onPick(w.id)}
              style={{
                minHeight: 76,
                padding: "var(--space-4)",
                borderRadius: "var(--radius-control)",
                border: `1px solid ${w.id === value ? "var(--ink)" : "var(--surface-border)"}`,
                background: w.id === value ? "var(--surface)" : "var(--canvas)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "var(--space-3)",
                textAlign: "left",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <Text fw={600} size="md">
                  {w.name}
                </Text>
                <Text size="sm" c="dimmed">
                  {metaText(w)}
                </Text>
              </div>
              {w.id === value ? <StatusPill status="RECEIVED" label="Selected" /> : <IconArrowRight size={16} aria-hidden="true" />}
            </UnstyledButton>
          ))}
        </SimpleGrid>
      )}
    </Card>
  );
}

function WhoStep({ warehouseId, wantedPo, onStart, onBack }: { warehouseId: number; wantedPo: number | null; onStart: (who: { vendorId?: number | null; poId?: number | null }) => void; onBack?: () => void }) {
  const expected = useQuery({ queryKey: ["expected", warehouseId], queryFn: () => get<Expected>(`/receiving/expected?warehouseId=${warehouseId}`) });
  const ai = useQuery({ queryKey: ["ai"], queryFn: () => get<{ available: boolean; packingSlip?: boolean }>("/ai/status") });
  const orders = offerablePurchaseOrders(expected.data ?? []).sort((a, b) => Number(b.id === wantedPo) - Number(a.id === wantedPo));
  const missingWanted = wantedPo != null && expected.data != null && !orders.some((po) => po.id === wantedPo);
  return (
    <Stack gap="md">
      {expected.error ? <Problem error={expected.error} retry={() => expected.refetch()} /> : null}
      {missingWanted ? (
        <AlertBanner tone="warn" action={onBack ? <Button variant="subtle" size="md" style={{ minHeight: 48 }} onClick={onBack}>Change warehouse</Button> : null}>
          That order has no units billed and waiting to be received at this warehouse. Post the vendor bill first, or it may already be fully received.
        </AlertBanner>
      ) : null}
      <Card title="Who is it from?" subtitle="Posted bills with units still to receive">
        {orders.length > 0 ? (
          <Ruled label="Expected orders">
            {orders.map((po) => (
              <UnstyledButton
                key={po.id}
                className="ruled-row"
                onClick={() => onStart({ poId: po.id, vendorId: po.vendor?.id })}
                style={{ width: "100%", textAlign: "left", minHeight: 64, ...(po.id === wantedPo ? { background: "var(--ok-bg)" } : {}) }}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="ruled-row-title">{po.vendor?.name ?? "Vendor not set"}</div>
                  <div className="ruled-row-meta">
                    {po.number} · {po.lines.map((l) => `${l.outstanding} × ${l.item.name}`).join(", ")}
                  </div>
                </div>
                <div className="ruled-row-aside">
                  <Group gap="xs" wrap="nowrap">
                    {po.id === wantedPo ? <StatusPill status="RECEIVED" label="Selected" /> : null}
                    <IconBarcode size={20} aria-hidden="true" />
                  </Group>
                </div>
              </UnstyledButton>
            ))}
          </Ruled>
        ) : expected.data ? (
          <AlertBanner tone="warn" action={null}>
            No purchase orders have units billed and waiting to be received here. Post the vendor bill first.
          </AlertBanner>
        ) : (
          <Loader size="sm" />
        )}
      </Card>
      {ai.data?.available && ai.data.packingSlip !== false ? (
        <Group gap="xs" wrap="nowrap">
          <IconFileText size={16} aria-hidden="true" />
          <Text size="sm" c="dimmed">
            You can photograph the packing slip on the next screen and it will be read for you.
          </Text>
        </Group>
      ) : null}
      {onBack ? (
        <Group>
          <Button variant="subtle" size="md" style={{ minHeight: 48 }} onClick={onBack}>
            Back
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}

type Line = { key: string; itemId: number | null; item: Item | null; code: string | null; name: string | null; qty: number; serials: string[] };

function ScanAndCheck({ session, step, onStep, onDone, onAbandon }: { session: Session; step: number; onStep: (n: number) => void; onDone: (r: Result, lines: Line[]) => void; onAbandon: () => void }) {
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const expected = useQuery({ queryKey: ["expected", session.warehouseId], queryFn: () => get<Expected>(`/receiving/expected?warehouseId=${session.warehouseId}`) });
  const ai = useQuery({ queryKey: ["ai"], queryFn: () => get<{ available: boolean; packingSlip?: boolean }>("/ai/status") });
  const events = useLiveQuery(() => eventsFor(session.id), [session.id]) ?? [];
  const [scanning, setScanning] = useState(false);
  const [pendingSerialFor, setPendingSerialFor] = useState<Item | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [finishing, setFinishing] = useState(false);
  const [slip, setSlip] = useState<SlipRead | null>(null);
  const [reading, setReading] = useState(false);
  const [naming, setNaming] = useState<Line | null>(null);
  const [refuse, setRefuse] = useState<string | null>(null);

  // Keep trying to send: on every scan, on reconnect, and every 10 seconds.
  useEffect(() => {
    const up = () => {
      setOnline(true);
      void flush(session.id);
    };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const timer = setInterval(() => void flush(session.id), 10_000);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      clearInterval(timer);
    };
  }, [session.id]);

  const byKey = useMemo(() => {
    const map = new Map<string, Item>();
    for (const item of items.data ?? []) {
      if (item.isBundle) continue;
      for (const b of item.barcodes ?? []) map.set(b.code, item);
      map.set(item.sku.toUpperCase(), item);
    }
    return map;
  }, [items.data]);
  const itemById = (id: number | null) => (items.data ?? []).find((i) => i.id === id) ?? null;

  const lines: Line[] = useMemo(
    () => receiptLines(events).map((line) => ({ ...line, item: itemById(line.itemId) })),
    // itemById closes over the latest catalog. The catalog is the dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, items.data],
  );
  const pending = events.filter((e) => !e.sent).length;
  const po = expected.data?.find((p) => p.id === session.poId) ?? null;

  const record = useCallback(
    async (e: Omit<QueuedEvent, "sent" | "clientId" | "capturedAt" | "sessionId" | "companyId">) => {
      await enqueue({ ...e, sessionId: session.id });
      void flush(session.id);
    },
    [session.id],
  );

  const onScan = async (raw: string): Promise<ScanFeedback> => {
    const gs1 = parseGs1(raw);
    const code = barcodeKey(raw);
    const item = byKey.get(code) ?? null;
    if (pendingSerialFor && !item) {
      await record({ code: null, itemId: pendingSerialFor.id, qty: 1, serial: raw.trim(), unknownName: null, photo: null, source: "BARCODE" });
      setPendingSerialFor(null);
      return "ok";
    }
    if (item?.trackingMode === "SERIAL" && !gs1?.serial) {
      setPendingSerialFor(item);
      return "warn";
    }
    // A known case barcode counts units on the phone immediately. An unknown
    // code stays one package until the server says what the case holds.
    const packQty = item && item.trackingMode !== "SERIAL" ? (item.barcodes?.find((barcode) => barcode.code === code)?.packQty ?? 1) : 1;
    await record({ code: raw, itemId: item?.id ?? null, qty: packQty, serial: gs1?.serial ?? null, unknownName: null, photo: null, source: "BARCODE" });
    return item ? "ok" : "warn";
  };

  const bump = (line: Line, delta: number) => record({ code: line.code, itemId: line.itemId, qty: delta, serial: null, unknownName: line.name, photo: null, source: "MANUAL" });

  const readSlip = async (dataUrl: string) => {
    setScanning(false);
    setReading(true);
    try {
      const read = await post<SlipRead>("/ai/read-slip", { image: dataUrl, vendorId: session.vendorId });
      if (!read.available || read.ok === false) {
        toastErr(new Error(read.message ?? "The reader isn't set up here. Scan the boxes instead."));
      } else {
        setSlip(read);
        await patch(`/scan-sessions/${session.id}`, {
          vendorId: session.vendorId ?? read.vendor?.id ?? null,
          poId: session.poId ?? read.po?.id ?? null,
          slipRead: { documentNumber: read.slip.documentNumber, lines: read.lines.map((l) => ({ itemId: l.itemId, unitPriceCents: l.unitPriceCents })) },
        });
      }
    } catch (error) {
      toastErr(error);
    } finally {
      setReading(false);
    }
  };

  const acceptSlip = async () => {
    for (const line of slip?.lines ?? []) {
      if (!line.itemId) continue;
      if (line.item?.trackingMode === "SERIAL") {
        for (const serial of line.serials.slice(0, line.quantity)) await record({ code: null, itemId: line.itemId, qty: 1, serial, unknownName: null, photo: null, source: "AI" });
      } else {
        await record({ code: null, itemId: line.itemId, qty: line.quantity, serial: null, unknownName: null, photo: null, source: "AI" });
      }
    }
    setSlip(null);
  };

  const finish = async () => {
    setFinishing(true);
    try {
      const left = await flush(session.id);
      if (left > 0) throw new ApiError(`${left} scan(s) are still on this phone. They'll send when you have signal — then finish.`, 0);
      const saved = await eventsFor(session.id);
      const counted = receiptLines(saved).map((line) => ({ ...line, item: itemById(line.itemId) }));
      const result = await post<Result>(`/scan-sessions/${session.id}/submit`, { expectedEventCount: saved.length });
      await forget(session.id);
      onDone(result, counted);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setRefuse(error.message);
      else toastErr(error);
      setFinishing(false);
    }
  };

  const missingSerials = lines.filter((l) => l.item?.trackingMode === "SERIAL" && l.serials.length < l.qty);
  if (items.error) return <Problem error={items.error} retry={() => items.refetch()} />;
  if (finishing) {
    return (
      <ReceiptPrinter stage="processing">
        <ReceiptBody lines={lines} numbers={[]} landed={0} held={0} warehouseName="" />
      </ReceiptPrinter>
    );
  }
  const unknown = lines.filter((l) => !l.itemId);
  const counted = lines.reduce((s, l) => s + (l.itemId ? l.qty : 0), 0);

  return (
    <Stack gap="md">
      {!online || pending > 0 ? (
        <AlertBanner tone={online ? "ok" : "warn"} action={null}>
          <Group gap="xs" wrap="nowrap">
            <IconCloudOff size={18} aria-hidden="true" />
            <span>{online ? `Sending ${pending} scan(s)…` : `No signal. ${pending} scan(s) are saved on this phone and will send by themselves.`}</span>
          </Group>
        </AlertBanner>
      ) : null}

      {step === 2 && (
        <>
          {po ? (
            <Card title={`Expected on ${po.number}`}>
              <Ruled label={`Expected on ${po.number}`}>
                {po.lines.map((l) => {
                  const got = lines.find((x) => x.itemId === l.itemId)?.qty ?? 0;
                  return (
                    <RuledRow
                      key={l.id}
                      title={l.item.name}
                      meta={l.item.sku}
                      aside={
                        got === l.outstanding ? (
                          <StatusPill status="RECEIVED" label={`${got} / ${l.outstanding} · all in`} />
                        ) : (
                          <Text fw={600} size="sm" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {got} / {l.outstanding}
                          </Text>
                        )
                      }
                    />
                  );
                })}
              </Ruled>
            </Card>
          ) : null}
          <TactileButton size="xl" fullWidth onClick={() => setScanning(true)}>
            <IconBarcode size={28} aria-hidden="true" />
            {counted ? "Scan more" : "Open scanner"}
          </TactileButton>
          {reading ? (
            <Group>
              <Loader size="sm" />
              <Text>Reading the packing slip…</Text>
            </Group>
          ) : null}
          <LineList title="Scanned items" lines={lines} onBump={bump} onName={setNaming} />
          <AddByHand items={(items.data ?? []).filter((i) => !i.isBundle)} taken={lines.flatMap((l) => l.serials)} onAdd={(item, qty, serial) => record({ code: null, itemId: item.id, qty, serial, unknownName: null, photo: null, source: "MANUAL" })} />
          <Group justify="space-between" mt="xs">
            <Button variant="subtle" color="red" size="md" style={{ minHeight: 48 }} onClick={onAbandon}>
              Abandon delivery
            </Button>
            <Button size="lg" style={{ minHeight: 48 }} onClick={() => onStep(3)} disabled={lines.length === 0}>
              Check & finish
            </Button>
          </Group>
        </>
      )}

      {step === 3 && (
        <>
          <LineList title="Does this match what's in front of you?" lines={lines} onBump={bump} onName={setNaming} />
          {missingSerials.map((l) => (
            <AlertBanner key={l.key} tone="warn" action={null}>
              <Group gap="xs" wrap="nowrap">
                <IconAlertTriangle size={18} aria-hidden="true" />
                <span>{l.item?.name}: {l.qty} counted but {l.serials.length} serial(s). Scan each unit's serial label (or type it).</span>
              </Group>
            </AlertBanner>
          ))}
          {unknown.length ? (
            <AlertBanner tone="warn" action={null}>
              {unknown.length} unknown item(s) will be set aside for accounting to match. They don't stop you finishing.
            </AlertBanner>
          ) : null}
          {refuse ? <AlertBanner tone="error" action={null}>{refuse}</AlertBanner> : null}
          <Group justify="space-between" mt="xs">
            <Button variant="subtle" size="md" style={{ minHeight: 48 }} onClick={() => { setRefuse(null); onStep(2); }}>
              Back to scanning
            </Button>
            <TactileButton tone="signal" disabled={finishing || missingSerials.length > 0} onClick={finish}>
              <IconCheck size={22} aria-hidden="true" />
              Finish delivery
            </TactileButton>
          </Group>
        </>
      )}

      {scanning ? (
        <Scanner
          onScan={onScan}
          onClose={() => {
            setScanning(false);
            setPendingSerialFor(null);
          }}
          prompt={pendingSerialFor ? `Now scan the serial for ${pendingSerialFor.name}` : undefined}
          onPhoto={ai.data?.available && ai.data.packingSlip !== false ? readSlip : undefined}
        >
          <Group justify="space-between">
            <Text fw={600} style={{ color: "var(--hero-text)" }}>
              {counted} counted
            </Text>
            <Text size="sm" lineClamp={1} style={{ color: "var(--hero-muted)" }}>
              {lines.at(-1)?.item?.name ?? lines.at(-1)?.code ?? "Aim at a barcode"}
            </Text>
          </Group>
        </Scanner>
      ) : null}

      <Modal opened={slip != null} onClose={() => setSlip(null)} title="From the packing slip" fullScreen closeButtonProps={{ "aria-label": "Close", style: { minWidth: 48, minHeight: 48 } }}>
        {slip ? (
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              {slip.vendor ? `From ${slip.vendor.name}` : "Vendor not recognised"}
              {slip.po ? ` · ${slip.po.number}` : ""}. Check each line against the boxes, then add them.
            </Text>
            <Card title="Lines on slip">
              <Ruled label="Packing slip lines">
                {slip.lines.map((l, i) => (
                  <RuledRow
                    key={i}
                    title={l.item?.name ?? l.description}
                    meta={
                      l.itemId
                        ? l.serials.length ? `S/N ${l.serials.join(", ")}` : l.item?.sku
                        : "Not matched to an item — scan these boxes instead"
                    }
                    aside={
                      <StatusPill
                        status={l.itemId ? "RECEIVED" : "DRAFT"}
                        label={l.itemId ? plural(l.quantity, "unit") : "Scan boxes"}
                      />
                    }
                  />
                ))}
              </Ruled>
            </Card>
            <Button size="lg" style={{ minHeight: 48 }} onClick={acceptSlip}>
              Add the matched lines
            </Button>
          </Stack>
        ) : null}
      </Modal>

      <NameUnknown line={naming} onClose={() => setNaming(null)} onSave={async (name) => naming && record({ code: naming.code, itemId: null, qty: 0, serial: null, unknownName: name, photo: null, source: "MANUAL" })} />
    </Stack>
  );
}

function LineList({ title, lines, onBump, onName }: { title: string; lines: Line[]; onBump: (l: Line, d: number) => void; onName: (l: Line) => void }) {
  return (
    <Card title={title} subtitle={lines.length ? plural(lines.length, "item") : undefined}>
      <Ruled label={title} empty="Nothing scanned yet.">
        {lines.map((l) => (
          <div
            key={l.key}
            className="ruled-row"
            role="listitem"
            style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "var(--space-3)" }}
          >
            <div style={{ minWidth: 0, flex: "1 1 160px" }}>
              <div className="ruled-row-title">{l.item?.name ?? l.name ?? "Unknown item"}</div>
              <div className="ruled-row-meta">
                {l.itemId ? l.item?.sku : `Code ${l.code ?? "—"}`}
                {l.serials.length ? ` · ${l.serials.join(", ")}` : ""}
              </div>
              {!l.itemId ? (
                <Group gap="xs" wrap="wrap" mt={4}>
                  <StatusPill status="DRAFT" label="Unknown" />
                  <Anchor component="button" type="button" size="sm" style={{ minHeight: 48, display: "inline-flex", alignItems: "center" }} onClick={() => onName(l)}>
                    describe it
                  </Anchor>
                </Group>
              ) : null}
            </div>
            <Group gap={6} wrap="nowrap" style={{ flex: "0 0 auto" }}>
              <ActionIcon size={48} variant="default" onClick={() => onBump(l, -1)} aria-label={`One fewer ${l.item?.name ?? "item"}`} disabled={l.qty <= 0 || l.serials.length > 0}>
                <IconMinus />
              </ActionIcon>
              <Text fw={700} size="xl" w={40} ta="center" style={{ fontVariantNumeric: "tabular-nums" }}>
                {l.qty}
              </Text>
              <ActionIcon size={48} variant="default" onClick={() => onBump(l, 1)} aria-label={`One more ${l.item?.name ?? "item"}`} disabled={l.item?.trackingMode === "SERIAL"}>
                <IconPlus />
              </ActionIcon>
            </Group>
          </div>
        ))}
      </Ruled>
    </Card>
  );
}

function AddByHand({ items, taken, onAdd }: { items: Item[]; taken: string[]; onAdd: (item: Item, qty: number, serial: string | null) => void }) {
  const [itemId, setItemId] = useState<string | null>(null);
  const [serial, setSerial] = useState("");
  const item = items.find((i) => String(i.id) === itemId) ?? null;
  const needsSerial = item?.trackingMode === "SERIAL";
  const typed = serial.trim();
  const duplicate = needsSerial && typed !== "" && taken.includes(typed);
  const add = () => {
    if (!item || (needsSerial && (!typed || duplicate))) return;
    onAdd(item, 1, needsSerial ? typed : null);
    setSerial("");
    if (!needsSerial) setItemId(null);
  };
  return (
    <Card title="Add by hand">
      <Stack gap="sm">
        <Group align="flex-end" wrap="wrap" gap="sm">
          <Select
            label="No barcode? Pick the item"
            placeholder="Search by name or SKU"
            data={items.map((i) => ({ value: String(i.id), label: `${i.name} · ${i.sku}${i.trackingMode === "SERIAL" ? " · serial" : ""}` }))}
            value={itemId}
            onChange={(v) => {
              setItemId(v);
              setSerial("");
            }}
            searchable
            style={{ flex: "1 1 200px" }}
            size="md"
            styles={{ input: { minHeight: 48 } }}
          />
          {needsSerial ? null : (
            <Button size="lg" h={48} variant="light" disabled={!item} onClick={add}>
              Add 1
            </Button>
          )}
        </Group>
        {needsSerial ? (
          <Group align="flex-end" wrap="wrap" gap="sm">
            <TextInput
              label={`Serial number for this ${item?.name ?? "unit"}`}
              placeholder="Type the serial on the label"
              value={serial}
              onChange={(e) => setSerial(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") add();
              }}
              error={duplicate ? "This serial is already on this delivery" : undefined}
              style={{ flex: "1 1 200px" }}
              size="md"
              styles={{ input: { minHeight: 48 } }}
            />
            <Button size="lg" h={48} variant="light" disabled={!typed || duplicate} onClick={add}>
              Add unit
            </Button>
          </Group>
        ) : null}
      </Stack>
    </Card>
  );
}

function NameUnknown({ line, onClose, onSave }: { line: Line | null; onClose: () => void; onSave: (name: string) => Promise<unknown> }) {
  const [name, setName] = useState("");
  return (
    <Modal opened={line != null} onClose={onClose} title="What is it?" closeButtonProps={{ "aria-label": "Close", style: { minWidth: 48, minHeight: 48 } }}>
      <Stack>
        <Text size="sm" c="dimmed">
          A few words for accounting, e.g. "blue box, 6-axis arm". They'll match it to an item.
        </Text>
        <TextInput value={name} onChange={(e) => setName(e.currentTarget.value)} size="md" styles={{ input: { minHeight: 48 } }} autoFocus />
        <Button
          size="lg"
          style={{ minHeight: 48 }}
          onClick={async () => {
            await onSave(name);
            setName("");
            onClose();
          }}
          disabled={!name.trim()}
        >
          Save
        </Button>
      </Stack>
    </Modal>
  );
}

/** The WH-IN receipt as printed: what came in, where, by whom, and where it stands. */
function ReceiptBody({ lines, numbers, landed, held, warehouseName, unknown = [] }: { lines: Line[]; numbers: string[]; landed: number; held: number; warehouseName: string; unknown?: Result["unknown"] }) {
  const { profile } = useProfile();
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => get<Setup>("/setup") });
  const now = new Date();
  return (
    <>
      <div className="receipt-head">
        <b>{(setup.data?.company.name || "Warehouse").toUpperCase()}</b>
        Warehouse receipt
      </div>
      <div>{numbers.join(", ") || "WH-IN —"}</div>
      <div>
        {now.toLocaleDateString("en-US")} {now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
      </div>
      <div>
        {warehouseName}
        {profile ? ` · ${profile.name}` : ""}
      </div>
      <hr className="receipt-rule" />
      {lines
        .filter((l) => l.itemId)
        .map((l) => (
          <div className="receipt-line" key={l.key}>
            <span>{l.qty}</span>
            <span>
              {l.item?.name}
              <small>
                {l.item?.sku}
                {l.serials.length ? ` · ${l.serials.join(", ")}` : ""}
              </small>
            </span>
          </div>
        ))}
      {unknown.map((u, i) => (
        <div className="receipt-line" key={`u${i}`}>
          <span>{u.qty}</span>
          <span>
            {u.name ?? "Unknown item"}
            <small>set aside · code {u.code ?? "—"}</small>
          </span>
        </div>
      ))}
      <hr className="receipt-rule" />
      <div className="receipt-total">
        <span>In stock now</span>
        <b>{landed}</b>
      </div>
      <div className="receipt-total">
        <span>Awaiting the bill</span>
        <b>{held}</b>
      </div>
      <hr className="receipt-rule" />
      <div>{held > 0 ? "Accounting has the draft bill. Nothing more to do here." : "Booked against the vendor's bill. Stock is live."}</div>
    </>
  );
}

function DoneStep({ result, lines, warehouseName, onAnother, onHome }: { result: Result; lines: Line[]; warehouseName: string; onAnother: () => void; onHome: () => void }) {
  const [stage, setStage] = useState<PrinterStage>("printing");
  useEffect(() => {
    const t = setTimeout(() => setStage("complete"), 1800);
    return () => clearTimeout(t);
  }, []);
  return (
    <Stack align="stretch" gap="lg">
      <ReceiptPrinter stage={stage}>
        <ReceiptBody lines={lines} numbers={result.receiptNumbers} landed={result.landedUnits} held={result.heldUnits} warehouseName={warehouseName} unknown={result.unknown} />
      </ReceiptPrinter>
      <Text ta="center" size="lg" fw={500}>
        {result.heldUnits > 0
          ? `${plural(result.heldUnits, "unit")} ${result.heldUnits === 1 ? "is" : "are"} counted and waiting for accounting to post the bill.`
          : `${plural(result.landedUnits, "unit")} ${result.landedUnits === 1 ? "is" : "are"} in stock now.`}
      </Text>
      <TactileButton size="xl" fullWidth onClick={onAnother} className="no-print">
        Receive another delivery
      </TactileButton>
      <Group justify="center" className="no-print">
        <Button variant="subtle" size="md" style={{ minHeight: 48 }} onClick={() => window.print()}>
          Print receipt
        </Button>
        <Button variant="subtle" size="md" style={{ minHeight: 48 }} onClick={onHome} component={Link} to="/">
          Back to home
        </Button>
      </Group>
    </Stack>
  );
}
