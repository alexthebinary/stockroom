import { Button, Modal, SimpleGrid, Stack, Text, TextInput } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertBanner } from "../../components/Card";
import { get, post } from "../../lib/api";
import type { Item } from "../../lib/types";

export type LabelItem = Pick<Item, "id" | "sku" | "name" | "trackingMode" | "isBundle">;
export type LabelPhotoWork = "reading" | "saving" | null;
type Notice = { tone: "ok" | "warn"; text: string };
type Draft = { name: string; sku: string; barcode: string; brand: string };
type LabelRead =
  | { available: false }
  | { available: true; ok: false; message: string }
  | {
    available: true;
    ok: true;
    label: { name: string | null; productName: string | null; sku: string | null; modelNumber: string | null; barcode: string | null; brand: string | null };
    match: { item: LabelItem } | null;
  };

async function labelJpeg(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Couldn't open the photo");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    image.close();
  }
}

export function PhotoOfLabel({ children, work, onWork, onCount }: {
  children: ReactNode;
  work: LabelPhotoWork;
  onWork: (work: LabelPhotoWork) => void;
  onCount: (item: LabelItem, created: boolean) => Promise<Notice>;
}) {
  const status = useQuery({ queryKey: ["ai"], queryFn: () => get<{ available: boolean }>("/ai/status") });
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveError, setSaveError] = useState("");

  const read = async (file: File) => {
    onWork("reading");
    setNotice(null);
    setSaveError("");
    try {
      const image = await labelJpeg(file);
      const result = await post<LabelRead>("/ai/read-label", { image });
      if (!result.available) {
        setNotice({ tone: "warn", text: "The photo reader is unavailable. Add the item by hand." });
      } else if (!result.ok) {
        setNotice({ tone: "warn", text: result.message });
      } else if (result.match) {
        setNotice(await onCount(result.match.item, false));
      } else {
        const { label } = result;
        setDraft({
          name: label.name?.trim() || label.productName?.trim() || "",
          sku: label.sku?.trim() || label.modelNumber?.trim() || "",
          barcode: label.barcode?.trim() || "",
          brand: label.brand?.trim() || "",
        });
      }
    } catch {
      setNotice({ tone: "warn", text: "Couldn't read that photo. Try again or add the item by hand." });
    } finally {
      onWork(null);
    }
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || work || !draft.name.trim() || !draft.sku.trim()) return;
    onWork("saving");
    setSaveError("");
    try {
      const barcode = draft.barcode.trim();
      const item = await post<LabelItem>("/items", {
        name: draft.name.trim(),
        sku: draft.sku.trim(),
        brand: draft.brand.trim() || null,
        barcodes: barcode ? [{ raw: barcode }] : [],
      });
      setDraft(null);
      setNotice(await onCount(item, true));
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Couldn't save the item. Try again.");
    } finally {
      onWork(null);
    }
  };

  if (!status.data?.available && !work && !notice && !draft) return children;

  return (
    <>
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm" style={{ alignItems: "center" }}>
        {children}
        {status.data?.available ? (
          <Button variant="default" size="lg" style={{ minHeight: 56 }} loading={work === "reading"} onClick={() => input.current?.click()}>
            Photo of label
          </Button>
        ) : null}
      </SimpleGrid>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Label photo"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file && !work) void read(file);
        }}
      />
      {work === "reading" ? <Text role="status">Reading the label…</Text> : null}
      {notice ? <AlertBanner tone={notice.tone} action={null}>{notice.text}</AlertBanner> : null}
      <Modal opened={draft !== null} onClose={() => { if (!work) setDraft(null); }} title="New item">
        {draft ? (
          <form onSubmit={save}>
            <Stack>
              <TextInput label="Name" required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })} />
              <TextInput label="SKU" required maxLength={64} value={draft.sku} onChange={(event) => setDraft({ ...draft, sku: event.currentTarget.value })} />
              <TextInput label="Barcode" value={draft.barcode} onChange={(event) => setDraft({ ...draft, barcode: event.currentTarget.value })} />
              <TextInput label="Brand" maxLength={60} value={draft.brand} onChange={(event) => setDraft({ ...draft, brand: event.currentTarget.value })} />
              {saveError ? <AlertBanner tone="warn" action={null}>{saveError}</AlertBanner> : null}
              <Button type="submit" loading={work === "saving"} disabled={!draft.name.trim() || !draft.sku.trim()}>
                Save and count
              </Button>
            </Stack>
          </form>
        ) : null}
      </Modal>
    </>
  );
}
