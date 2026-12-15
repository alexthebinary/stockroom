import { DomainError } from "@pi/domain";
import { ZodError } from "zod";
import { inTx, type Db } from "../db";
import { FULFILLMENT_TOPIC, REFUND_TOPIC } from "./outbox";
import { applyShopifyEvent, ParkChannelEvent } from "./shopify/orders";
import { pushShopifyEvent } from "./shopify/push";

export async function drainChannelEvents(db: Db) {
  for (let count = 0; count < 20; count++) {
    const processed = await inTx(db, async (tx) => {
      const [regularJob] = await tx.$queryRaw<{ id: string }[]>`
        SELECT e.id FROM "ChannelEvent" e
        JOIN "ChannelConnection" c ON c.id = e."connectionId"
        WHERE e.status IN ('RECEIVED', 'FAILED') AND e."runAfter" <= NOW()
          AND c.enabled AND c.kind = 'SHOPIFY'
          AND (e.direction <> 'OUT' OR e.topic <> ${REFUND_TOPIC})
          AND (e.direction <> 'OUT' OR e.topic <> ${FULFILLMENT_TOPIC} OR NOT EXISTS (
            SELECT 1 FROM "ChannelEvent" earlier
             WHERE earlier."connectionId" = e."connectionId" AND earlier.direction = 'OUT' AND earlier.topic = e.topic
               AND earlier.status <> 'DONE'
               AND earlier.payload->>'orderId' = e.payload->>'orderId'
               AND (earlier.payload->>'sequence')::integer < (e.payload->>'sequence')::integer
          ))
        ORDER BY e."runAfter", e."createdAt", e.id
        LIMIT 1 FOR UPDATE OF e SKIP LOCKED`;
      // Refunds use a transaction advisory lock so they can commit the send
      // marker independently on the event row before calling Shopify.
      const job = regularJob ?? (await tx.$queryRaw<{ id: string }[]>`
        SELECT e.id FROM "ChannelEvent" e
        JOIN "ChannelConnection" c ON c.id = e."connectionId"
        WHERE e.status IN ('RECEIVED', 'FAILED') AND e."runAfter" <= NOW()
          AND c.enabled AND c.kind = 'SHOPIFY' AND e.direction = 'OUT' AND e.topic = ${REFUND_TOPIC}
        ORDER BY e."runAfter", e."createdAt", e.id
        LIMIT 1`)[0];
      if (!job) return false;
      if (!regularJob) {
        const [claim] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${`channel-refund:${job.id}`}, 0)) AS locked`;
        if (!claim?.locked) return false;
      }
      const event = await tx.channelEvent.findUniqueOrThrow({ where: { id: job.id }, include: { connection: true } });
      if (!regularJob && (!event.connection.enabled || !["RECEIVED", "FAILED"].includes(event.status) || event.runAfter > new Date())) return true;
      await tx.$executeRaw`SAVEPOINT channel_work`;
      try {
        let parkReason: string | undefined;
        let runAfter: Date | undefined;
        const result = event.direction === "OUT"
          ? await pushShopifyEvent(db, tx, event.connection, event)
          : await applyShopifyEvent(tx, event.connection, event);
        if (result instanceof Date) runAfter = result;
        else if (typeof result === "string") parkReason = result;
        else if (result && "park" in result) parkReason = result.park;
        await tx.channelEvent.update({
          where: { id: event.id },
          data: runAfter
            ? { status: "RECEIVED", error: null, runAfter }
            : { status: parkReason ? "PARKED" : "DONE", error: parkReason ?? null, attempts: { increment: 1 } },
        });
      } catch (error) {
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT channel_work`;
        const park = error instanceof ParkChannelEvent || error instanceof ZodError ||
          (error instanceof DomainError && !/on hand and costed|not enough stock/i.test(error.message));
        const message = error instanceof ZodError
          ? error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")
          : error instanceof Error ? error.message : "Channel processing failed";
        const delay = Math.min(3_600_000, 1000 * 2 ** Math.min(12, event.attempts));
        await tx.channelEvent.update({
          where: { id: event.id },
          data: {
            status: park ? "PARKED" : "FAILED", error: message.slice(0, 1000),
            attempts: { increment: 1 }, runAfter: new Date(Date.now() + delay),
          },
        });
      }
      return true;
    }, { timeout: 60_000 });
    if (!processed) return;
  }
}
