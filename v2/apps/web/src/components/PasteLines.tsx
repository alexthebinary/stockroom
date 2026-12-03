import { matchPasteLines, parsePasteLines, type PasteKind, type PasteLine } from "@pi/domain";
import { Button, Group, Modal, Stack, Text, Textarea } from "@mantine/core";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from "react";
import { usePhone } from "../lib/phone";
import { DataTable, type Column } from "./DataTable";
import { toastErr, usd } from "./ui";

const modalStyles = {
  content: {
    background: "var(--surface)",
    color: "var(--text)",
    border: "1px solid var(--surface-border)",
    borderRadius: "var(--radius-card)",
    boxShadow: "var(--shadow-card)",
  } satisfies CSSProperties,
  header: { background: "transparent" } satisfies CSSProperties,
  title: { color: "var(--text-strong)", fontSize: "var(--text-lg)", fontWeight: 600, lineHeight: 1.3 } satisfies CSSProperties,
};

const closeButton = { "aria-label": "Close", style: { minWidth: 44, minHeight: 44 } };

export type PasteItem = { id: number; sku: string; name: string; barcode?: string | null };
export type PastePreviewCell = { label: string; value: ReactNode };
export type PastedLine = PasteLine & { item: PasteItem };

export type PasteLinesModalProps = {
  opened: boolean;
  onClose: () => void;
  title: string;
  kind: PasteKind;
  items: PasteItem[];
  applyLabel: string;
  /**
   * Called with the matched rows. The modal closes after this resolves.
   * Return false to keep it open (the preview and its warnings stay visible).
   */
  onApply: (matched: PastedLine[]) => void | false | Promise<void | false>;
  /** Extra preview columns. Every row should return the same labels, in the same order. */
  describe?: (line: PastedLine) => PastePreviewCell[];
};

export function PasteLinesModal({ opened, onClose, title, kind, items, applyLabel, onApply, describe }: PasteLinesModalProps) {
  const phone = usePhone();
  const [text, setText] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const amountLabel = kind === "price" ? "Price" : "Cost";

  useEffect(() => {
    if (!opened) {
      setText("");
      setShowPreview(false);
      setBusy(false);
    }
  }, [opened]);

  const parsed = useMemo(() => (showPreview ? parsePasteLines(text, kind) : null), [showPreview, text, kind]);
  const match = useMemo(() => (parsed ? matchPasteLines(parsed.lines, items) : null), [parsed, items]);
  const matched = match?.matched ?? [];

  const columns = useMemo(() => {
    const base: Column<PastedLine>[] = [
      { key: "sku", label: "SKU", width: 140, primary: true, mono: true, render: (row) => row.sku },
      { key: "item", label: "Item", minWidth: 160, render: (row) => row.item.name },
      { key: "qty", label: "Qty", width: 88, align: "right", render: (row) => row.qty },
    ];
    if (kind !== "count") base.push({ key: "amount", label: amountLabel, width: 120, align: "right", render: (row) => usd(row.amountCents) });
    const labels = describe && matched[0] ? describe(matched[0]).map((cell) => cell.label) : [];
    labels.forEach((label, index) => {
      base.push({
        key: `extra-${index}`,
        label,
        render: (row) => (describe ? describe(row)[index]?.value : null) ?? "—",
      });
    });
    return base;
  }, [amountLabel, describe, kind, matched]);

  const preview = () => {
    if (busy || text.trim() === "") return;
    setShowPreview(true);
  };

  const apply = async () => {
    if (busy || matched.length === 0) return;
    setBusy(true);
    try {
      const keepOpen = await onApply(matched);
      if (keepOpen !== false) onClose();
    } catch (error) {
      toastErr(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      styles={modalStyles}
      opened={opened}
      onClose={() => { if (!busy) onClose(); }}
      title={title}
      size="lg"
      fullScreen={phone}
      closeOnClickOutside={!busy}
      closeOnEscape={!busy}
      closeButtonProps={closeButton}
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">Copy a block from Excel. A header row is optional. Nothing is saved until you apply.</Text>
        <Textarea
          label="Paste rows from Excel"
          autosize
          minRows={6}
          maxRows={16}
          value={text}
          disabled={busy}
          onChange={(event) => {
            setText(event.currentTarget.value);
            setShowPreview(false);
          }}
          placeholder={kind === "count" ? "sku\tqty\nABC-1\t2" : "sku\tqty\tprice\nABC-1\t2\t12.50"}
          styles={{ input: { fontFamily: "ui-monospace, monospace" } }}
        />
        {parsed && match ? (
          <>
            {parsed.notes.map((note) => <Text key={note} size="sm" style={{ color: "var(--warn-fg)" }}>{note}</Text>)}
            {parsed.problems.map((problem, index) => (
              <Text key={`${problem.row}-${index}`} size="sm" style={{ color: "var(--warn-fg)" }}>Row {problem.row}: {problem.message}</Text>
            ))}
            {match.unknown.length > 0 ? <Text size="sm">Not found: {match.unknown.map((line) => line.sku).join(", ")}</Text> : null}
            <DataTable
              variant="card"
              label="Pasted lines"
              rows={matched}
              rowKey={(row) => `${row.row}-${row.sku}`}
              empty="No matching items."
              columns={columns}
              phone={(row) => ({
                title: row.sku,
                meta: [
                  row.item.name,
                  `Qty ${row.qty}`,
                  kind === "count" ? null : `${amountLabel} ${usd(row.amountCents)}`,
                  ...(describe?.(row) ?? []).flatMap((cell) => (typeof cell.value === "string" || typeof cell.value === "number" ? [`${cell.label} ${cell.value}`] : [])),
                ].filter((part) => part != null && part !== "").join(" · "),
              })}
            />
          </>
        ) : null}
        <Group justify="flex-end">
          <Button variant="default" style={{ minHeight: 44 }} onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="default" style={{ minHeight: 44 }} onClick={preview} disabled={busy || text.trim() === ""}>Preview</Button>
          <Button style={{ minHeight: 44 }} onClick={() => void apply()} loading={busy} disabled={matched.length === 0}>{applyLabel}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
