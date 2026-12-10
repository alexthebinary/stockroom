import { barcodeKey } from "@pi/domain";
import { ActionIcon, Button, Group, NumberInput, Progress, Select, Stack, Text, TextInput, UnstyledButton } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IconArrowRight, IconBarcode, IconCheck, IconMinus, IconPlus } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { AlertBanner, Card } from "../../components/Card";
import { TactileButton } from "../../components/kitchen/TactileButton";
import { PasteLinesModal, type PastedLine } from "../../components/PasteLines";
import { Ruled } from "../../components/Ruled";
import { StatusPill } from "../../components/StatusPill";
import { Loading, PageHeader, plural, Problem, toastErr } from "../../components/ui";
import { get, post } from "../../lib/api";
import type { Item, Warehouse } from "../../lib/types";
import { type ScanFeedback, Scanner } from "../scan/Scanner";
import { PhotoOfLabel, type LabelItem, type LabelPhotoWork } from "./PhotoOfLabel";

type CountLine = { itemId: number; sku: string; name: string; expected: number; counted: number; ready: boolean };
type ItemStock = { balances: { warehouseId: number; onHand: number }[] };
type Posted = { docNumber: string };

const lastWarehouse = () => {
  try {
    return Number(localStorage.getItem("pi.warehouse")) || null;
  } catch {
    return null;
  }
};

const stocktakeReason = (now = new Date()) => {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `Stock count ${now.getFullYear()}-${month}-${day}`;
};

/** Serial-tracked units and bundles have no countable on-hand quantity here. */
function blockReason(item: LabelItem): string | null {
  if (item.trackingMode === "SERIAL") return "Serial-tracked; count each unit from its serial record";
  if (item.isBundle) return "A bundle has no stock of its own; count its components";
  return null;
}

function difference(line: CountLine): { status: string; label: string } | null {
  if (!line.ready) return null;
  const delta = line.counted - line.expected;
  if (delta < 0) return { status: "OVERDUE", label: `short ${-delta}` };
  if (delta > 0) return { status: "OPEN", label: `over ${delta}` };
  return { status: "POSTED", label: "ok" };
}

/** Counted minus expected, with a sign on a gain. Zero stays "0". */
function signedDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return String(delta);
}

/**
 * Phone count: pick the warehouse, count what is in front of you, then post
 * every difference as one ADJ document. Items left off the list stay as they are.
 */
export function Stocktake() {
  const queryClient = useQueryClient();
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: () => get<Warehouse[]>("/warehouses") });
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [warehouseId, setWarehouseId] = useState<number | null>(lastWarehouse());
  const [lines, setLines] = useState<CountLine[]>([]);
  const [posted, setPosted] = useState<string | null>(null);
  const onlyWarehouse = warehouses.data?.length === 1 ? warehouses.data[0]!.id : null;

  useEffect(() => {
    if (onlyWarehouse == null || posted) return;
    if (warehouseId !== onlyWarehouse) setWarehouseId(onlyWarehouse);
    if (step === 1) setStep(2);
  }, [onlyWarehouse, warehouseId, step, posted]);

  const pickWarehouse = (id: number) => {
    if (id !== warehouseId) setLines([]);
    setWarehouseId(id);
    try {
      localStorage.setItem("pi.warehouse", String(id));
    } catch {
      // The choice still applies to this count.
    }
    setStep(2);
  };

  const visibleSteps = onlyWarehouse == null ? 3 : 2;
  const visibleStep = posted ? visibleSteps : onlyWarehouse == null ? step : step - 1;
  const warehouse = warehouses.data?.find((w) => w.id === warehouseId) ?? null;

  return (
    <div className="pi-pilot">
      <PageHeader
        title="Scanner"
        subtitle="Count what is on the shelf and correct any difference."
        action={<StatusPill status="OPEN" label={`Step ${visibleStep} of ${visibleSteps}`} />}
      />
      <Stack gap="md">
        <Progress aria-label={`Step ${visibleStep} of ${visibleSteps}`} value={(visibleStep / visibleSteps) * 100} color="lime.4" size="sm" />
        {warehouses.error ? <Problem error={warehouses.error} retry={() => warehouses.refetch()} /> : null}
        {!warehouses.data && !warehouses.error ? <Loading /> : null}

        {posted && warehouseId ? (
          <PostedStep docNumber={posted} onAnother={() => { setPosted(null); setLines([]); setStep(onlyWarehouse == null ? 1 : 2); void queryClient.invalidateQueries(); }} />
        ) : null}

        {!posted && step === 1 && warehouses.data && onlyWarehouse == null ? (
          <WhereStep warehouses={warehouses.data} value={warehouseId} onPick={pickWarehouse} />
        ) : null}

        {!posted && step >= 2 && warehouseId && warehouse ? (
          <CountStep
            key={warehouse.id}
            warehouse={warehouse}
            step={step === 3 ? 3 : 2}
            lines={lines}
            setLines={setLines}
            onStep={setStep}
            onBack={onlyWarehouse == null ? () => setStep(1) : undefined}
            onPosted={(docNumber) => {
              setPosted(docNumber);
              void queryClient.invalidateQueries();
            }}
          />
        ) : null}
      </Stack>
    </div>
  );
}

function WhereStep({ warehouses, value, onPick }: { warehouses: Warehouse[]; value: number | null; onPick: (id: number) => void }) {
  return (
    <Card title="Which warehouse are you counting?">
      {warehouses.length === 0 ? (
        <AlertBanner tone="warn" action={null}>
          No warehouses yet. An admin adds them under Settings.
        </AlertBanner>
      ) : (
        <Ruled label="Warehouses">
          {warehouses.map((w) => (
            <UnstyledButton key={w.id} className="ruled-row" onClick={() => onPick(w.id)} style={{ width: "100%", textAlign: "left", minHeight: 64 }}>
              <div style={{ minWidth: 0 }}>
                <div className="ruled-row-title">{w.name}</div>
                <div className="ruled-row-meta">{w.code}</div>
              </div>
              <div className="ruled-row-aside">
                {w.id === value ? <StatusPill status="RECEIVED" label="Last used" /> : <IconArrowRight size={16} aria-hidden="true" />}
              </div>
            </UnstyledButton>
          ))}
        </Ruled>
      )}
    </Card>
  );
}

function CountStep({
  warehouse,
  step,
  lines,
  setLines,
  onStep,
  onBack,
  onPosted,
}: {
  warehouse: Warehouse;
  step: 2 | 3;
  lines: CountLine[];
  setLines: Dispatch<SetStateAction<CountLine[]>>;
  onStep: (step: 2 | 3) => void;
  onBack?: () => void;
  onPosted: (docNumber: string) => void;
}) {
  const queryClient = useQueryClient();
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  // On hand at this warehouse. Rows with nothing here are omitted, so a listed item missing from this result is expected 0.
  // A row that is present without a numeric onHand is unknown, not zero: the per-item fetch fills it in.
  const stock = useQuery({
    queryKey: ["stocktake-on-hand", warehouse.id],
    queryFn: () => get<{ id: number; onHand?: number }[]>(`/items?warehouseId=${warehouse.id}`),
  });
  const expectedCache = useRef(new Map<number, number>());
  const loading = useRef(new Set<number>());
  const [scanning, setScanning] = useState(false);
  const [photoWork, setPhotoWork] = useState<LabelPhotoWork>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [reason, setReason] = useState(stocktakeReason);
  const [finishing, setFinishing] = useState(false);
  const [pick, setPick] = useState<string | null>(null);

  const expectedQty = (itemId: number): number | null => {
    const cached = expectedCache.current.get(itemId);
    if (cached != null) return cached;
    if (!stock.isSuccess) return null;
    const row = stock.data?.find((item) => item.id === itemId);
    if (row) return typeof row.onHand === "number" ? row.onHand : null;
    if (items.data?.some((item) => item.id === itemId)) return 0;
    return null;
  };

  const ensureExpected = async (itemId: number) => {
    if (expectedQty(itemId) != null || loading.current.has(itemId)) return;
    loading.current.add(itemId);
    try {
      const detail = await get<ItemStock>(`/items/${itemId}`);
      const expected = detail.balances.find((balance) => balance.warehouseId === warehouse.id)?.onHand ?? 0;
      expectedCache.current.set(itemId, expected);
      setLines((prev) => prev.map((line) => (line.itemId === itemId ? { ...line, expected, ready: true } : line)));
    } catch (error) {
      toastErr(error);
    } finally {
      loading.current.delete(itemId);
    }
  };

  useEffect(() => {
    if (!stock.isSuccess) return;
    const unknown = new Set<number>();
    for (const row of stock.data ?? []) {
      if (typeof row.onHand === "number") expectedCache.current.set(row.id, row.onHand);
      else unknown.add(row.id);
    }
    setLines((prev) => {
      let dirty = false;
      const next = prev.map((line) => {
        if (line.ready) return line;
        // Present, but onHand is not a number: unknown. Leave it for the per-item fetch.
        if (unknown.has(line.itemId)) return line;
        const known = expectedCache.current.get(line.itemId);
        const listed = items.data?.some((item) => item.id === line.itemId) ?? false;
        if (known == null && !listed) return line;
        dirty = true;
        return { ...line, expected: known ?? 0, ready: true };
      });
      return dirty ? next : prev;
    });
    // Lines already on screen were waiting on this list. A missing number is not zero.
    for (const line of lines) {
      if (!line.ready && unknown.has(line.itemId)) void ensureExpected(line.itemId);
    }
    // `lines` is the list at the moment the stock query settles. Later adds fetch themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stock.isSuccess, stock.data, items.data, setLines]);

  const pasteItems = useMemo(
    () => (items.data ?? []).flatMap((item) => {
      const codes = [...new Set((item.barcodes ?? []).map((barcode) => barcode.code.trim()).filter((code) => code !== ""))];
      if (codes.length === 0) return [{ id: item.id, sku: item.sku, name: item.name }];
      return codes.map((barcode) => ({ id: item.id, sku: item.sku, name: item.name, barcode }));
    }),
    [items.data],
  );

  const byKey = useMemo(() => {
    const map = new Map<string, Item>();
    for (const item of items.data ?? []) {
      for (const barcode of item.barcodes ?? []) map.set(barcode.code, item);
      map.set(item.sku.toUpperCase(), item);
    }
    return map;
  }, [items.data]);

  const addCount = async (item: LabelItem, by = 1): Promise<boolean> => {
    const known = expectedCache.current.get(item.id);
    setLines((prev) => {
      const hit = prev.find((line) => line.itemId === item.id);
      if (hit) return prev.map((line) => (line.itemId === item.id ? { ...line, counted: line.counted + by } : line));
      return [...prev, { itemId: item.id, sku: item.sku, name: item.name, expected: known ?? 0, counted: by, ready: known != null }];
    });
    setNote(null);
    if (known != null || loading.current.has(item.id)) return true;
    loading.current.add(item.id);
    try {
      // Valuation is the company total. This count is one warehouse, so expected is that warehouse's on hand.
      const detail = await get<ItemStock>(`/items/${item.id}`);
      const expected = detail.balances.find((balance) => balance.warehouseId === warehouse.id)?.onHand ?? 0;
      expectedCache.current.set(item.id, expected);
      setLines((prev) => prev.map((line) => (line.itemId === item.id ? { ...line, expected, ready: true } : line)));
      return true;
    } catch (error) {
      toastErr(error);
      setLines((prev) => prev.filter((line) => line.itemId !== item.id));
      return false;
    } finally {
      loading.current.delete(item.id);
    }
  };

  const onScan = async (raw: string): Promise<ScanFeedback> => {
    if (!items.data) {
      setNote("The item list is still loading. Scan again in a moment.");
      return "warn";
    }
    const item = byKey.get(barcodeKey(raw)) ?? null;
    if (!item) {
      setNote(`No item has the barcode ${raw.trim()}.`);
      return "warn";
    }
    const why = blockReason(item);
    if (why) {
      setNote(`${item.name}: ${why}`);
      return "warn";
    }
    return (await addCount(item)) ? "ok" : "error";
  };

  const countLabelItem = async (item: LabelItem, created: boolean) => {
    const why = blockReason(item);
    if (why) return { tone: "warn", text: `${item.name}: ${why}` } as const;
    if (created) {
      expectedCache.current.set(item.id, 0);
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    }
    if (await addCount(item)) return { tone: "ok", text: `Added one ${item.name}.` } as const;
    return { tone: "warn", text: `Couldn't count ${item.name}. Try again or add it by hand.` } as const;
  };

  const applyCounts = (matched: PastedLine[]) => {
    const catalog = new Map((items.data ?? []).map((item) => [item.id, item]));
    const notes: string[] = [];
    const accepted: { item: Item; qty: number; expected: number | null }[] = [];
    for (const line of matched) {
      const item = catalog.get(line.item.id);
      if (!item) continue;
      const why = blockReason(item);
      if (why) {
        notes.push(`${item.sku}: ${why}`);
        continue;
      }
      accepted.push({ item, qty: line.qty, expected: expectedQty(item.id) });
    }
    setNote(notes.length ? notes.join(" ") : null);
    setLines((prev) => {
      const next = [...prev];
      for (const { item, qty, expected } of accepted) {
        const index = next.findIndex((line) => line.itemId === item.id);
        const current = index === -1 ? null : next[index]!;
        const row: CountLine = {
          itemId: item.id,
          sku: item.sku,
          name: item.name,
          expected: expected ?? current?.expected ?? 0,
          counted: qty,
          ready: expected != null || current?.ready === true,
        };
        if (index === -1) next.push(row);
        else next[index] = row;
      }
      return next;
    });
    for (const { item, expected } of accepted) {
      if (expected != null) expectedCache.current.set(item.id, expected);
      else void ensureExpected(item.id);
    }
  };

  const setCounted = (itemId: number, value: number | string) => {
    const counted = value === "" || !Number.isFinite(Number(value)) ? 0 : Math.max(0, Math.floor(Number(value)));
    setLines((prev) => prev.map((line) => (line.itemId === itemId ? { ...line, counted } : line)));
  };

  const chooseItem = (id: string | null) => {
    setPick(null);
    const item = items.data?.find((row) => String(row.id) === id);
    if (!item || blockReason(item)) return;
    void addCount(item);
  };

  const pending = lines.some((line) => !line.ready);
  const diffs = lines.filter((line) => line.ready && line.counted !== line.expected);
  const countedUnits = lines.reduce((sum, line) => sum + line.counted, 0);

  const finish = async () => {
    setFinishing(true);
    try {
      const result = await post<Posted>("/adjustments/batch", diffs.map((line) => ({
        itemId: line.itemId,
        warehouseId: warehouse.id,
        qty: line.counted - line.expected,
        reason: reason.trim(),
      })));
      onPosted(result.docNumber);
    } catch (error) {
      toastErr(error);
      setFinishing(false);
    }
  };

  if (items.error) return <Problem error={items.error} retry={() => items.refetch()} />;

  return (
    <Stack gap="md">
      <Card>
        <Group justify="space-between" align="center" wrap="nowrap">
          <div>
            <Text fw={600}>{warehouse.name}</Text>
            <Text size="sm" c="dimmed">{warehouse.code}</Text>
          </div>
          {onBack ? (
            <Button variant="default" size="compact-md" onClick={onBack} disabled={photoWork !== null}>
              Change
            </Button>
          ) : null}
        </Group>
      </Card>

      {step === 2 ? (
        <>
          <PhotoOfLabel work={photoWork} onWork={setPhotoWork} onCount={countLabelItem}>
            <TactileButton size="xl" fullWidth onClick={() => setScanning(true)} disabled={photoWork !== null}>
              <IconBarcode size={28} aria-hidden="true" />
              {lines.length ? "Scan more" : "Open scanner"}
            </TactileButton>
          </PhotoOfLabel>
          <Button variant="default" size="lg" fullWidth onClick={() => setPasteOpen(true)}>
            Paste counts
          </Button>
          {note ? <AlertBanner tone="warn" action={null}>{note}</AlertBanner> : null}
          <CountList
            title="Counted items"
            subtitle={lines.length ? plural(lines.length, "item") : undefined}
            empty="Nothing counted yet. Scan a barcode or search for an item."
            lines={lines}
            onCounted={setCounted}
          />
          <Card title="Add by hand">
            <Select
              label="No barcode? Search for the item"
              placeholder="Name or SKU"
              data={(items.data ?? []).map((item) => {
                const why = blockReason(item);
                return { value: String(item.id), label: why ? `${item.name} · ${item.sku} · ${why}` : `${item.name} · ${item.sku}`, disabled: why != null };
              })}
              value={pick}
              onChange={chooseItem}
              searchable
              size="md"
            />
          </Card>
          <Group justify="flex-end" mt="xs">
            <Button size="lg" onClick={() => onStep(3)} disabled={lines.length === 0 || pending || photoWork !== null}>
              Review
            </Button>
          </Group>
        </>
      ) : null}

      {step === 3 ? (
        <>
          <CountList
            title="Review"
            subtitle="Only lines that differ from on hand are posted. Items you did not count are left as they are. A partial count is fine."
            empty="Nothing differs from on hand, so there is nothing to post."
            lines={diffs}
            readOnly
          />
          <Card title="Adjustment note">
            <TextInput
              label="Reason"
              description="This text is stored on the adjustment."
              value={reason}
              onChange={(event) => setReason(event.currentTarget.value)}
              required
              size="md"
            />
          </Card>
          <Group justify="space-between" mt="xs">
            <Button variant="subtle" size="md" onClick={() => onStep(2)}>
              Back to counting
            </Button>
            <TactileButton tone="signal" disabled={finishing || diffs.length === 0 || reason.trim().length < 3} onClick={() => void finish()}>
              <IconCheck size={22} aria-hidden="true" />
              Finish count
            </TactileButton>
          </Group>
        </>
      ) : null}

      <PasteLinesModal
        opened={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="Paste counts"
        kind="count"
        items={pasteItems}
        applyLabel="Use these counts"
        onApply={applyCounts}
        describe={(line) => {
          const expected = expectedQty(line.item.id);
          return [
            { label: "Expected", value: expected == null ? "…" : String(expected) },
            { label: "Variance", value: expected == null ? "…" : signedDelta(line.qty - expected) },
          ];
        }}
      />

      {scanning ? (
        <Scanner onScan={onScan} onClose={() => setScanning(false)}>
          <Group justify="space-between">
            <Text fw={600} style={{ color: "var(--hero-text)" }}>
              {countedUnits} counted
            </Text>
            <Text size="sm" lineClamp={1} style={{ color: "var(--hero-muted)" }}>
              {lines.at(-1)?.name ?? "Aim at a barcode"}
            </Text>
          </Group>
        </Scanner>
      ) : null}
    </Stack>
  );
}

function CountList({
  title,
  subtitle,
  empty,
  lines,
  onCounted,
  readOnly,
}: {
  title: string;
  subtitle?: string;
  empty: string;
  lines: CountLine[];
  onCounted?: (itemId: number, value: number | string) => void;
  readOnly?: boolean;
}) {
  return (
    <Card title={title} subtitle={subtitle}>
      <Ruled label={readOnly ? "Differences" : "Counted items"} empty={empty}>
        {lines.map((line) => {
          const diff = difference(line);
          return (
            <div key={line.itemId} className="ruled-row" role="listitem" style={{ display: "block" }}>
              <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                <div style={{ minWidth: 0 }}>
                  <div className="ruled-row-title">{line.name}</div>
                  <div className="ruled-row-meta">
                    {line.sku} · on hand {line.ready ? line.expected : "…"}
                  </div>
                </div>
                <span aria-live="polite">
                  <StatusPill status={diff ? diff.status : "UNPAID"} label={diff ? diff.label : "…"} />
                </span>
              </Group>
              {readOnly ? (
                <Text size="sm" mt="xs">
                  Counted {line.counted}
                </Text>
              ) : (
                <Group gap={6} wrap="nowrap" mt="xs">
                  <ActionIcon size={44} variant="default" aria-label={`One fewer ${line.name}`} disabled={line.counted <= 0} onClick={() => onCounted?.(line.itemId, line.counted - 1)}>
                    <IconMinus />
                  </ActionIcon>
                  <NumberInput
                    aria-label={`Counted ${line.name}`}
                    value={line.counted}
                    onChange={(value) => onCounted?.(line.itemId, value)}
                    min={0}
                    allowDecimal={false}
                    allowNegative={false}
                    hideControls
                    clampBehavior="strict"
                    w={88}
                    styles={{ input: { height: 44, minHeight: 44, textAlign: "center", fontSize: "var(--text-lg)", fontWeight: 700 } }}
                  />
                  <ActionIcon size={44} variant="default" aria-label={`One more ${line.name}`} onClick={() => onCounted?.(line.itemId, line.counted + 1)}>
                    <IconPlus />
                  </ActionIcon>
                </Group>
              )}
            </div>
          );
        })}
      </Ruled>
    </Card>
  );
}

function PostedStep({ docNumber, onAnother }: { docNumber: string; onAnother: () => void }) {
  return (
    <Stack gap="md">
      <Card title="Stock count posted" action={<StatusPill status="POSTED" label={docNumber} />}>
        <Text size="sm" c="dimmed">
          {docNumber} records every difference from this count.
        </Text>
      </Card>
      <TactileButton tone="signal" fullWidth to={`/adjustments/${encodeURIComponent(docNumber)}`}>
        Open {docNumber}
      </TactileButton>
      <Button variant="default" size="lg" onClick={onAnother}>
        Count again
      </Button>
    </Stack>
  );
}
