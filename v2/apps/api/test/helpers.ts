import { DomainError } from "@pi/domain";
import { expect } from "vitest";
import type { Clarifier } from "../src/ai/clarifier";
import type { Reader } from "../src/ai/reader";
import { audit } from "../src/audit";
import { buildApp } from "../src/app";
import { checkBooks } from "../src/books";
import { createDb, inTx, type Db, type Tx } from "../src/db";
import { syncChart } from "../src/ledger";
import { receive, type Arrival } from "../src/purchasing/receive";
import { resolveUnknown, submitSession } from "../src/purchasing/scan";
import { shipSalesOrder } from "../src/routes/sales";

let db: Db | undefined;

export function testDb(): Db {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("The API test database was not initialized");
  db ??= createDb(url);
  return db;
}

/** Empty every table (keeping the migrations) and seed the chart, as a fresh install would. */
export async function resetDb(): Promise<Db> {
  const d = testDb();
  const tables = await d.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await d.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  await syncChart(d);
  return d;
}

export type Client = ReturnType<typeof client>;

/** An HTTP client against the in-process app, acting as `profileId` when given. */
export function client(profileId?: number, reader: Reader | null = null, clarifier: Clarifier | null = null) {
  const app = buildApp({ db: testDb(), reader, clarifier });
  const call = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => {
    const response = await app.inject({
      method,
      url,
      payload: payload as never,
      headers: profileId ? { "x-profile": String(profileId) } : {},
    });
    const body = response.body ? JSON.parse(response.body) : null;
    return { status: response.statusCode, body };
  };
  return {
    app,
    profileId,
    get: (url: string) => call("GET", url),
    post: (url: string, payload?: unknown) => call("POST", url, payload ?? {}),
    put: (url: string, payload?: unknown) => call("PUT", url, payload ?? {}),
    patch: (url: string, payload?: unknown) => call("PATCH", url, payload ?? {}),
    del: (url: string) => call("DELETE", url),
  };
}

const reverseFlow = { allowReverseFlow: true };

async function runLegacy(client: Client, work: (ctx: { tx: Tx; actor: string }) => Promise<unknown>) {
  try {
    const body = await inTx(testDb(), async (tx) => {
      const profile = client.profileId ? await tx.profile.findUniqueOrThrow({ where: { id: client.profileId } }) : null;
      return work({ tx, actor: profile?.name ?? "setup" });
    });
    return { status: 200, body: JSON.parse(JSON.stringify(body)) };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { status: error.status, body: { error: error.message } };
  }
}

/** Reproduce historical documents for accounting and concurrency regression tests. */
export function receiveBeforeBill(ctx: Parameters<typeof receive>[0], input: Parameters<typeof receive>[1]) {
  return receive(ctx, input, reverseFlow);
}

export function submitBeforeBill(ctx: Parameters<typeof submitSession>[0], id: number, expectedEventCount: number) {
  return submitSession(ctx, id, expectedEventCount, reverseFlow);
}

export function legacyReceive(client: Client, poId: number, items: (Omit<Arrival, "serials"> & { serials?: string[] })[]) {
  return runLegacy(client, async (ctx) => {
    const po = await ctx.tx.purchaseOrder.findUniqueOrThrow({ where: { id: poId } });
    return receiveBeforeBill(ctx, {
      warehouseId: po.warehouseId, vendorId: po.vendorId, poId,
      arrivals: items.map((item) => ({ ...item, serials: item.serials ?? [] })),
    });
  });
}

export function legacySubmit(client: Client, id: number, expectedEventCount: number) {
  return runLegacy(client, async (ctx) => {
    const result = await submitBeforeBill(ctx, id, expectedEventCount);
    await audit(ctx.tx, ctx.actor, "delivery.submitted", "ScanSession", id, result);
    return result;
  });
}

export function legacyResolve(client: Client, id: number, input: { code: string; itemId: number; learn?: boolean }) {
  return runLegacy(client, (ctx) => resolveUnknown(ctx, id, { name: null, serials: [], learn: true, ...input }, reverseFlow));
}

export function legacyShip(client: Client, id: number, lines?: { lineId: number; qty: number }[]) {
  return runLegacy(client, (ctx) => shipSalesOrder(ctx, id, lines, reverseFlow));
}

/** Assert a response status, showing the server's message when it is not what was expected. */
export function ok<T extends { status: number; body: unknown }>(response: T, status = 200): T {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
  return response;
}

export async function expectBooksSound() {
  const report = await checkBooks(testDb());
  expect(report.problems, "books should be sound").toEqual([]);
  return report;
}

/** A fresh company with the sample data and an admin, a clerk and an accountant. */
export async function sampleCompany() {
  await resetDb();
  const anon = client();
  ok(await anon.put("/api/setup/company", { name: "Test Co", homeState: "PA" }));
  const admin = ok(await anon.post("/api/profiles", { name: "Ada Admin", job: "ADMIN" })).body;
  const clerk = ok(await anon.post("/api/profiles", { name: "Cal Clerk", job: "CLERK" })).body;
  const accountant = ok(await anon.post("/api/profiles", { name: "Ann Accountant", job: "ACCOUNTING" })).body;
  ok(await client(admin.id).post("/api/setup/sample-data"));
  const d = testDb();
  const ids = {
    warehouse: (await d.warehouse.findFirstOrThrow()).id,
    supplier: (await d.vendor.findFirstOrThrow({ where: { kind: "SUPPLIER" } })).id,
    carrier: (await d.vendor.findFirstOrThrow({ where: { kind: "CARRIER" } })).id,
    widget: (await d.item.findUniqueOrThrow({ where: { sku: "SAMPLE-WIDGET" } })).id,
    robot: (await d.item.findUniqueOrThrow({ where: { sku: "SAMPLE-ROBOT" } })).id,
    openBox: (await d.item.findUniqueOrThrow({ where: { sku: "SAMPLE-WIDGET-OB" } })).id,
  };
  return { ids, admin: client(admin.id), clerk: client(clerk.id), accountant: client(accountant.id), profiles: { admin, clerk, accountant } };
}
