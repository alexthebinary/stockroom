import { DomainError } from "@pi/domain";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { currentCompanyId, MAIN, type Companies } from "../companies";
import { inTx, Prisma, type Db } from "../db";
import { parse } from "../http";
import { enqueueProductCreate, enqueueStock } from "./outbox";
import { clientFor, encryptShopifySecret, SHOP_DOMAIN, shopLocations, shopName, shopifySecret, subscribeShopify, verifyShopifyHmac } from "./shopify/client";
import { findVariantsBySku, findVariantsBySkus } from "./shopify/products";
import { drainChannelEvents } from "./worker";

export const CHANNEL_WEBHOOK_PATH = "/api/channels/:company/:connectionId/webhook";
const connectionParam = z.object({ connectionId: z.string().min(1).max(100) });
const connectionSummary = {
  id: true, kind: true, shopDomain: true, clientId: true, enabled: true, defaultWarehouseId: true,
} satisfies Prisma.ChannelConnectionSelect;
const warehouseId = z.number().int().positive().nullable();
const clientIdField = z.string().trim().min(1).max(200);
const secretField = z.string().trim().min(1).max(500);

async function checkWarehouse(db: Db, id: number | null | undefined) {
  if (id != null && !await db.warehouse.findFirst({ where: { id, isActive: true }, select: { id: true } })) {
    throw new DomainError("Choose an active warehouse.", 400);
  }
}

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

  app.get("/api/channels", async () => db.channelConnection.findMany({
    where: { kind: "SHOPIFY" }, select: connectionSummary, orderBy: { shopDomain: "asc" },
  }));

  app.post("/api/channels", async (request, reply) => {
    const input = parse(z.object({
      shopDomain: z.string().trim().toLowerCase().max(255).regex(SHOP_DOMAIN),
      clientId: clientIdField, clientSecret: secretField, defaultWarehouseId: warehouseId.optional(),
    }), request.body);
    await checkWarehouse(db, input.defaultWarehouseId);
    const created = await db.channelConnection.create({
      data: {
        kind: "SHOPIFY", shopDomain: input.shopDomain, clientId: input.clientId,
        secretRef: encryptShopifySecret(input.clientSecret), defaultWarehouseId: input.defaultWarehouseId,
      },
      select: connectionSummary,
    });
    return reply.code(201).send(created);
  });

  app.put("/api/channels/:connectionId", async (request) => {
    const connection = await shopifyConnection(request);
    const input = parse(z.object({
      clientId: clientIdField.optional(), clientSecret: secretField.optional(),
      defaultWarehouseId: warehouseId.optional(), enabled: z.boolean().optional(),
    }).strict(), request.body);
    if (input.clientId && input.clientId !== connection.clientId && !input.clientSecret) {
      throw new DomainError("Enter the client secret for the new client ID.", 400);
    }
    await checkWarehouse(db, input.defaultWarehouseId);
    return db.channelConnection.update({
      where: { id: connection.id },
      data: {
        clientId: input.clientId, defaultWarehouseId: input.defaultWarehouseId, enabled: input.enabled,
        secretRef: input.clientSecret ? encryptShopifySecret(input.clientSecret) : undefined,
      },
      select: connectionSummary,
    });
  });

  app.post("/api/channels/:connectionId/test", async (request) => {
    const connection = await shopifyConnection(request);
    return shopName(clientFor(connection));
  });

  app.get("/api/channels/:connectionId/locations", async (request) => {
    const connection = await shopifyConnection(request);
    const [locations, maps] = await Promise.all([
      shopLocations(clientFor(connection)),
      db.channelLocationMap.findMany({
        where: { connectionId: connection.id }, select: { externalLocationId: true, warehouseId: true },
      }),
    ]);
    const mapping = new Map(maps.map((row) => [row.externalLocationId, row.warehouseId]));
    return locations.map(({ id, name }) => ({ id, name, warehouseId: mapping.get(id) ?? null }));
  });

  app.put("/api/channels/:connectionId/location-map", async (request) => {
    const connection = await shopifyConnection(request);
    const input = parse(z.object({
      locationId: z.string().regex(/^gid:\/\/shopify\/Location\/[1-9]\d*$/).max(100),
      warehouseId,
    }), request.body);
    await checkWarehouse(db, input.warehouseId);
    const key = { connectionId: connection.id, externalLocationId: input.locationId };
    if (input.warehouseId === null) await db.channelLocationMap.deleteMany({ where: key });
    else {
      try {
        await db.channelLocationMap.upsert({
          where: { connectionId_externalLocationId: key },
          create: { ...key, warehouseId: input.warehouseId }, update: { warehouseId: input.warehouseId },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new DomainError("This warehouse is already mapped to another Shopify location.", 400);
        }
        throw error;
      }
    }
    return { id: input.locationId, warehouseId: input.warehouseId };
  });

  app.get("/api/channels/:connectionId/events", async (request) => {
    const connection = await shopifyConnection(request);
    return db.channelEvent.findMany({
      where: { connectionId: connection.id }, // A stock push reuses its row for each new quantity, so order by the last change, not the first.
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 50,
      select: { id: true, topic: true, status: true, error: true, createdAt: true, updatedAt: true },
    });
  });

  app.post("/api/channels/:connectionId/subscribe", async (request) => {
    const connection = await shopifyConnection(request);
    const base = process.env.CHANNEL_WEBHOOK_BASE_URL ?? "https://profit.doctor";
    const url = new URL(`/api/channels/${currentCompanyId()}/${encodeURIComponent(connection.id)}/webhook`, base);
    await subscribeShopify(clientFor(connection), url.toString());
    return { ok: true };
  });

  app.get("/api/channels/:connectionId/products/candidates", async (request) => {
    const connection = await shopifyConnection(request);
    const [items, links] = await Promise.all([
      db.item.findMany({
        where: { isActive: true, isSample: false, isBundle: false, priceCents: { not: null } },
        select: { id: true, sku: true, name: true, priceCents: true },
        orderBy: { sku: "asc" },
      }),
      db.channelLink.findMany({ where: { connectionId: connection.id, kind: "ITEM" }, select: { localId: true } }),
    ]);
    const linkedIds = new Set(links.map((l) => l.localId));
    const unlinked = items.filter((item) => item.sku.trim().length > 0 && !linkedIds.has(item.id));
    if (!unlinked.length) return [];

    const client = clientFor(connection);
    const bySku = await findVariantsBySkus(client, unlinked.map((item) => item.sku));
    const candidates: { id: number; sku: string; name: string; priceCents: number }[] = [];
    for (const item of unlinked) {
      const matches = bySku.get(item.sku) ?? [];
      if (matches.length === 1) {
        const key = { connectionId: connection.id, kind: "ITEM" as const, externalId: matches[0]!.id };
        await db.channelLink.upsert({
          where: { connectionId_kind_externalId: key },
          create: { ...key, localId: item.id },
          update: { localId: item.id },
        });
      } else if (matches.length === 0) {
        candidates.push({ id: item.id, sku: item.sku, name: item.name, priceCents: item.priceCents! });
      }
    }
    return candidates;
  });

  app.post("/api/channels/:connectionId/products", async (request) => {
    const connection = await shopifyConnection(request);
    if (!connection.enabled) throw new DomainError("The channel is disabled", 409);
    const { itemIds } = parse(z.object({ itemIds: z.array(z.number().int().positive()).min(1).max(500) }), request.body);
    return inTx(db, (tx) => enqueueProductCreate(tx, connection.id, itemIds));
  });

  app.post("/api/channels/:connectionId/push-stock", async (request) => {
    const connection = await shopifyConnection(request);
    if (!connection.enabled) throw new DomainError("The channel is disabled", 409);
    // Link every active item to its Shopify variant by SKU first: until now an item was linked only when an
    // order for it arrived, so a newly connected store never received stock for items that had not sold yet.
    const client = clientFor(connection);
    const items = await db.item.findMany({ where: { isActive: true }, select: { id: true, sku: true } });
    let linked = 0;
    for (const item of items) {
      if (!item.sku) continue;
      const matches = await findVariantsBySku(client, item.sku);
      if (matches.length !== 1) continue;
      const key = { connectionId: connection.id, kind: "ITEM" as const, externalId: matches[0]!.id };
      await db.channelLink.upsert({ where: { connectionId_kind_externalId: key }, create: { ...key, localId: item.id }, update: { localId: item.id } });
      linked += 1;
    }
    return inTx(db, async (tx) => {
      const locations = await tx.channelLocationMap.findMany({ where: { connectionId: connection.id } });
      const links = await tx.channelLink.findMany({ where: { connectionId: connection.id, kind: "ITEM" } });
      const itemIds = new Set(links.map(({ localId }) => localId));
      const warehouses = new Set(locations.map(({ warehouseId }) => warehouseId));
      for (const itemId of itemIds) for (const warehouseId of warehouses) {
        await enqueueStock(tx, itemId, warehouseId, connection.id);
      }
      return { linked, queued: itemIds.size * locations.length };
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
