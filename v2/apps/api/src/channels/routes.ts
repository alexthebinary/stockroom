import { DomainError } from "@pi/domain";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { currentCompanyId, MAIN, type Companies } from "../companies";
import { inTx, type Db, type Prisma } from "../db";
import { parse } from "../http";
import { enqueueStock } from "./outbox";
import { clientFor, shopDetails, shopifySecret, subscribeShopify, verifyShopifyHmac } from "./shopify/client";
import { drainChannelEvents } from "./worker";

export const CHANNEL_WEBHOOK_PATH = "/api/channels/:company/:connectionId/webhook";
const connectionParam = z.object({ connectionId: z.string().min(1).max(100) });

export function registerChannels(app: FastifyInstance, db: Db, main: Db, companies?: Companies | null) {
  const running = new Map<Db, Promise<void>>();
  function drain(companyDb: Db) {
    if (running.has(companyDb)) return;
    const work = drainChannelEvents(companyDb).catch((error) => {
      app.log.error({ err: error }, "Channel event processing failed");
    }).finally(() => { running.delete(companyDb); });
    running.set(companyDb, work);
  }
  let timer: NodeJS.Timeout | undefined;
  app.addHook("onListen", async () => {
    const tick = () => {
      if (!companies) return drain(main);
      for (const id of companies.companyIds()) {
        const companyDb = companies.dbFor(id);
        if (companyDb) drain(companyDb);
      }
    };
    tick();
    timer = setInterval(tick, 1000).unref();
  });
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await Promise.all(running.values());
  });

  app.register(async (raw) => {
    raw.removeContentTypeParser("application/json");
    raw.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, buffer, done) => done(null, buffer));
    const received = new WeakMap<FastifyRequest, Db>();
    raw.post(CHANNEL_WEBHOOK_PATH, {
      onResponse: async (request) => {
        const companyDb = received.get(request);
        if (companyDb) drain(companyDb);
      },
    }, async (request) => {
      const { company, connectionId } = parse(connectionParam.extend({ company: z.string() }), request.params);
      async function save(companyDb: Db) {
        const connection = await companyDb.channelConnection.findUnique({ where: { id: connectionId } });
        if (!connection || connection.kind !== "SHOPIFY" || !connection.enabled) throw new DomainError("Channel connection was not found", 404);
        const rawBody = request.body;
        const hmac = request.headers["x-shopify-hmac-sha256"];
        const domain = request.headers["x-shopify-shop-domain"];
        if (!Buffer.isBuffer(rawBody) || typeof hmac !== "string" || typeof domain !== "string" ||
            domain.toLowerCase() !== connection.shopDomain ||
            !verifyShopifyHmac(rawBody, hmac, shopifySecret(connection.secretRef))) {
          throw new DomainError("Invalid Shopify webhook signature", 401);
        }
        const externalId = request.headers["x-shopify-webhook-id"];
        const topic = request.headers["x-shopify-topic"];
        if (typeof externalId !== "string" || !externalId || externalId.length > 128 ||
            typeof topic !== "string" || !topic || topic.length > 128) {
          throw new DomainError("The Shopify event ID or topic is missing or invalid", 400);
        }
        let payload: unknown;
        try {
          // Shopify's REST payloads can carry 64-bit numeric IDs. Keep their
          // exact decimal spelling even when JS cannot represent the number.
          payload = JSON.parse(rawBody.toString("utf8"), (_key, value, context?: { source?: string }) => {
            if (typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value) &&
                context?.source && /^[0-9]+$/.test(context.source)) return context.source;
            return value;
          });
        } catch {
          throw new DomainError("Invalid Shopify webhook JSON", 400);
        }
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw new DomainError("Invalid Shopify webhook payload", 400);
        }
        const inserted = await companyDb.channelEvent.createMany({
          data: { connectionId, externalId, topic, payload: payload as Prisma.InputJsonObject }, skipDuplicates: true,
        });
        if (inserted.count) received.set(request, companyDb);
        return { ok: true };
      }
      if (companies) return companies.runInCompany(company, save);
      if (company !== MAIN) throw new DomainError("That company was not found", 404);
      return save(main);
    });
  });

  async function shopifyConnection(request: FastifyRequest) {
    const { connectionId } = parse(connectionParam, request.params);
    const connection = await db.channelConnection.findUnique({ where: { id: connectionId } });
    if (!connection || connection.kind !== "SHOPIFY") throw new DomainError("Channel connection was not found", 404);
    return connection;
  }

  app.post("/api/channels/:connectionId/test", async (request) => shopDetails(clientFor(await shopifyConnection(request))));

  app.post("/api/channels/:connectionId/subscribe", async (request) => {
    const connection = await shopifyConnection(request);
    const base = process.env.CHANNEL_WEBHOOK_BASE_URL ?? "https://profit.doctor";
    const url = new URL(`/api/channels/${currentCompanyId()}/${encodeURIComponent(connection.id)}/webhook`, base);
    await subscribeShopify(clientFor(connection), url.toString());
    return { ok: true };
  });

  app.post("/api/channels/:connectionId/push-stock", async (request) => {
    const connection = await shopifyConnection(request);
    if (!connection.enabled) throw new DomainError("The channel is disabled", 409);
    return inTx(db, async (tx) => {
      const locations = await tx.channelLocationMap.findMany({ where: { connectionId: connection.id } });
      const links = await tx.channelLink.findMany({ where: { connectionId: connection.id, kind: "ITEM" } });
      const itemIds = new Set(links.map(({ localId }) => localId));
      const warehouses = new Set(locations.map(({ warehouseId }) => warehouseId));
      for (const itemId of itemIds) for (const warehouseId of warehouses) {
        await enqueueStock(tx, itemId, warehouseId, connection.id);
      }
      return { queued: itemIds.size * locations.length };
    });
  });

  app.post("/api/channels/:connectionId/events/:eventId/retry", async (request) => {
    const { eventId } = parse(z.object({ eventId: z.string() }), request.params);
    const connection = await shopifyConnection(request);
    const updated = await db.channelEvent.updateMany({
      where: { id: eventId, connectionId: connection.id, status: { in: ["PARKED", "FAILED"] } },
      data: { status: "RECEIVED", error: null, runAfter: new Date() },
    });
    if (!updated.count) throw new DomainError("That channel event is not available to retry", 404);
    return { ok: true };
  });
}
