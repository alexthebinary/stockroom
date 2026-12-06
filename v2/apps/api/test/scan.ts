import { randomUUID } from "node:crypto";
import type { Client } from "./helpers";
import { legacySubmit, ok } from "./helpers";

type Scan = { code?: string; itemId?: number; qty?: number; serial?: string; unknownName?: string; clientId?: string };

/** Drive the clerk's "Receive delivery" over HTTP, exactly as the phone does. */
export async function deliver(clerk: Client, start: { warehouseId: number; vendorId?: number | null; poId?: number | null }, scans: Scan[], submit = (client: Client, id: number, expectedEventCount: number) =>
  client.post(`/api/scan-sessions/${id}/submit`, { expectedEventCount })) {
  const session = ok(await clerk.post("/api/scan-sessions", { clientId: randomUUID(), ...start })).body;
  const events = scans.map((s) => ({
    clientId: s.clientId ?? randomUUID(),
    code: s.code,
    itemId: s.itemId,
    qty: s.qty ?? 1,
    serial: s.serial,
    unknownName: s.unknownName,
    source: s.code ? "BARCODE" : "MANUAL",
    capturedAt: new Date().toISOString(),
  }));
  if (events.length) ok(await clerk.post(`/api/scan-sessions/${session.id}/events`, { events }));
  const submitted = await submit(clerk, session.id, events.length);
  return { session, events, submitted };
}

export function deliverLegacy(clerk: Client, start: Parameters<typeof deliver>[1], scans: Scan[]) {
  return deliver(clerk, start, scans, legacySubmit);
}
