import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { client, resetDb, testDb } from "./helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("saves encrypted Shopify credentials, rotates them, and exposes only safe settings and event fields", async () => {
  const db = await resetDb();
  const originSecret = randomBytes(24).toString("hex");
  const newSecret = randomBytes(24).toString("hex");
  vi.stubEnv("CHANNEL_SECRET_KEY", randomBytes(32).toString("hex"));
  const c = client();
  try {
    const warehouse = await db.warehouse.create({ data: { name: "Main", code: "MAIN" } });
    const locationId = "gid://shopify/Location/7";
    const created = await c.app.inject({ method: "POST", url: "/api/channels", payload: {
      shopDomain: "  SHOP.myshopify.com ", clientId: "app-original", clientSecret: originSecret, defaultWarehouseId: warehouse.id,
    } });
    expect(created.statusCode).toBe(201);
    const connection = created.json();
    expect(connection).toMatchObject({ shopDomain: "shop.myshopify.com", clientId: "app-original", defaultWarehouseId: warehouse.id });
    expect(created.body.includes(originSecret)).toBe(false);
    expect(connection).not.toHaveProperty("secretRef");
    const path = `/api/channels/${connection.id}`;
    const stored = await db.channelConnection.findUniqueOrThrow({ where: { id: connection.id } });
    expect(stored.secretRef.startsWith("encrypted:v1:")).toBe(true);
    expect(stored.secretRef.includes(originSecret)).toBe(false);
    expect((await c.app.inject({ method: "PUT", url: path, payload: { clientId: "app-changed" } })).statusCode).toBe(400);
    const updated = await c.app.inject({ method: "PUT", url: path, payload: { clientId: "app-changed", clientSecret: newSecret } });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).not.toHaveProperty("secretRef");
    expect(updated.body.includes(newSecret)).toBe(false);

    const send = vi.fn(async (url: string, request: RequestInit) => {
      if (url.endsWith("/oauth/access_token")) {
        const values = new URLSearchParams(request.body as URLSearchParams);
        expect(values.get("client_id")).toBe("app-changed");
        expect(values.get("client_secret") === newSecret).toBe(true);
        return Response.json({ access_token: "test-access", expires_in: 86400 });
      }
      const input = JSON.parse(String(request.body));
      if (input.query.includes("ChannelShopName")) {
        expect(input.query).toContain("{ shop { name } }");
        expect(input.query).not.toContain("locations");
        return Response.json({ data: { shop: { name: "Shop" } } });
      }
      if (input.query.includes("ChannelLocations")) {
        return input.variables.after
          ? Response.json({ data: { locations: { nodes: [{ id: "gid://shopify/Location/8", name: "Back room" }], pageInfo: { hasNextPage: false, endCursor: null } } } })
          : Response.json({ data: { locations: { nodes: [{ id: locationId, name: "Retail" }], pageInfo: { hasNextPage: true, endCursor: "next" } } } });
      }
      throw new Error("Unexpected Shopify query");
    });
    vi.stubGlobal("fetch", send);
    expect((await c.app.inject({ method: "POST", url: `${path}/test` })).json()).toEqual({ shop: { name: "Shop" } });
    expect((await c.app.inject({ method: "PUT", url: `${path}/location-map`, payload: { locationId, warehouseId: warehouse.id + 100 } })).statusCode).toBe(400);
    expect((await c.app.inject({ method: "PUT", url: `${path}/location-map`, payload: { locationId, warehouseId: warehouse.id } })).statusCode).toBe(200);
    const listLocations = await c.app.inject(`${path}/locations`);
    expect(listLocations.json()).toEqual([
      { id: locationId, name: "Retail", warehouseId: warehouse.id },
      { id: "gid://shopify/Location/8", name: "Back room", warehouseId: null },
    ]);
    expect((await c.app.inject({ method: "PUT", url: `${path}/location-map`, payload: { locationId, warehouseId: null } })).statusCode).toBe(200);
    expect(await db.channelLocationMap.count()).toBe(0);

    const event = await db.channelEvent.create({ data: {
      connectionId: connection.id, externalId: "review", topic: "orders/paid", status: "PARKED", error: "Unknown SKU: WIDGET-7",
      payload: { privateField: originSecret },
    } });
    const listEvents = await c.app.inject(`${path}/events`);
    expect(listEvents.json()).toEqual([{
      id: event.id, topic: "orders/paid", status: "PARKED", error: "Unknown SKU: WIDGET-7", createdAt: event.createdAt.toISOString(), updatedAt: event.updatedAt.toISOString(),
    }]);
    expect((await c.app.inject({ method: "POST", url: `${path}/events/${event.id}/retry` })).statusCode).toBe(200);
    expect((await db.channelEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe("RECEIVED");
    expect((await c.app.inject({ method: "POST", url: `${path}/push-stock` })).json()).toEqual({ linked: 0, queued: 0 });

    const listConnections = await c.app.inject("/api/channels");
    expect(listConnections.json()).toEqual([{ ...connection, clientId: "app-changed" }]);
    for (const response of [listLocations, listEvents, listConnections]) {
      expect(response.body.includes(originSecret) || response.body.includes(newSecret) || response.body.includes("secretRef")).toBe(false);
    }
  } finally {
    await c.app.close();
  }
});

it("refuses to save a client secret when the server key is missing", async () => {
  const db = await resetDb();
  vi.stubEnv("CHANNEL_SECRET_KEY", "");
  const c = client();
  try {
    const response = await c.post("/api/channels", {
      shopDomain: "shop.myshopify.com", clientId: "test-app", clientSecret: "fixture-value",
    });
    expect(response.status).toBe(409);
    expect(await db.channelConnection.count()).toBe(0);
  } finally {
    await c.app.close();
  }
});
