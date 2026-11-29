import { barcodeKey, parseGs1 } from "@pi/domain";
import { Button, Stack, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { IconBarcode } from "@tabler/icons-react";
import { useState } from "react";
import { Card } from "../../components/Card";
import { Ruled, RuledRow } from "../../components/Ruled";
import { StatusPill } from "../../components/StatusPill";
import { PageHeader } from "../../components/ui";
import { get } from "../../lib/api";
import type { Item } from "../../lib/types";
import { Scanner } from "./Scanner";

/** Point the camera at a barcode and see what it reads. Nothing is saved. */
export function Practice() {
  const items = useQuery({ queryKey: ["items"], queryFn: () => get<Item[]>("/items") });
  const [open, setOpen] = useState(false);
  try { localStorage.setItem("pi.practiced", "1"); } catch { /* storage blocked */ }
  const [reads, setReads] = useState<{ code: string; what: string; matched: boolean }[]>([]);
  const lookup = (code: string) => {
    const key = barcodeKey(code);
    const item = (items.data ?? []).find((i) => i.barcodes?.some((b) => b.code === key) || i.sku.toUpperCase() === key);
    const serial = parseGs1(code)?.serial;
    return item
      ? { what: `${item.name}${serial ? ` · serial ${serial}` : ""}`, matched: true }
      : { what: "Not in the catalog (it would be set aside for accounting)", matched: false };
  };
  return (
    <div className="pi-pilot">
      <PageHeader title="Practice scan" subtitle="Nothing you scan here is saved." />
      <Stack gap="md">
        <Button size="xl" h={72} leftSection={<IconBarcode size={28} aria-hidden="true" />} onClick={() => setOpen(true)}>
          Open scanner
        </Button>
        <Card title="Recent scans" subtitle={reads.length ? "Latest barcode reads on this device" : undefined}>
          <Ruled label="Practice scans" empty="No barcodes scanned yet. Open the scanner and point at any barcode.">
            {reads.map((r, i) => (
              <RuledRow
                key={`${r.code}-${i}`}
                title={r.what}
                meta={r.code}
                aside={<StatusPill status={r.matched ? "RECEIVED" : "DRAFT"} label={r.matched ? "Matched" : "Unknown"} />}
              />
            ))}
          </Ruled>
        </Card>
      </Stack>
      {open ? (
        <Scanner
          onScan={(code) => {
            const { what, matched } = lookup(code);
            setReads((r) => [{ code, what, matched }, ...r].slice(0, 20));
            return matched ? "ok" : "warn";
          }}
          onClose={() => setOpen(false)}
        >
          <Text style={{ color: "var(--hero-text)" }}>{reads[0]?.what ?? "Aim at a barcode"}</Text>
        </Scanner>
      ) : null}
    </div>
  );
}
