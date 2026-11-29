import { describe, expect, it } from "vitest";
import { checkBooks } from "../src/books";
import { inTx } from "../src/db";
import { postEntry, reverseEntry } from "../src/ledger";
import { client, expectBooksSound, ok, resetDb, sampleCompany, testDb } from "./helpers";

describe("ledger", () => {
  it("refuses an unbalanced entry before it is written", async () => {
    const db = await resetDb();
    await expect(
      inTx(db, (tx) =>
        postEntry(tx, {
          event: "BILL_PAYMENT",
          date: new Date(),
          sourceType: "TEST",
          sourceId: 1,
          actor: "test",
          lines: [
            { role: "payable", amountCents: 100, vendorId: 1 },
            { role: "bank", amountCents: 99 },
          ],
        }),
      ),
    ).rejects.toThrow(/does not balance/);
  });

  it("seeds spreadsheet accounts and lets a document override the next posting", async () => {
    const { admin, ids } = await sampleCompany();
    const { documents, accounts } = ok(await admin.get("/api/transaction-map")).body;
    const byName = (name: string) => documents.find((document: { name: string }) => document.name === name);
    const sides = (document: { lines: { side: string; account: { code: string } }[] }) =>
      document.lines.map((line) => `${line.side} ${line.account.code}`).sort();
    expect(byName("Sales Invoice").class).toBe("POSTING");
    expect(sides(byName("Sales Invoice"))).toEqual(["CREDIT 1200", "CREDIT 2100", "CREDIT 4000", "CREDIT 4100", "DEBIT 1100", "DEBIT 5000"]);
    expect(sides(byName("Vendor Bill"))).toEqual(["CREDIT 2000", "DEBIT 1200"]);
    for (const name of ["Warehouse Issue", "Warehouse Receipt"]) {
      expect(byName(name)).toMatchObject({ class: "NON_POSTING", lines: [] });
    }
    const cash = accounts.find((account: { code: string }) => account.code === "1000");
    const equity = accounts.find((account: { code: string }) => account.code === "3000");
    const created = ok(await admin.post("/api/transaction-map", {
      name: "Capital contribution",
      class: "POSTING",
      lines: [
        { side: "DEBIT", role: "cash", label: "Cash received", accountId: cash.id },
        { side: "CREDIT", role: "equity", label: "Capital", accountId: equity.id },
      ],
    }), 201).body;
    expect(created).toMatchObject({ builtIn: false, eventType: null, lines: [{ accountId: cash.id }, { accountId: equity.id }] });
    expect((await admin.del(`/api/transaction-map/${byName("Sales Invoice").id}`)).status).toBe(409);

    const payment = byName("Vendor Bill Payment");
    const operating = ok(await admin.post("/api/accounts", { code: "1010", name: "Operating cash", type: "ASSET", normalSide: "DEBIT" })).body;
    ok(await admin.put(`/api/transaction-map/${payment.id}`, {
      lines: [{ side: "CREDIT", role: "bank", label: "Bank", accountId: operating.id }],
    }));
    const entry = await inTx(testDb(), (tx) => postEntry(tx, {
      event: "BILL_PAYMENT", date: new Date(), sourceType: "TEST", sourceId: 1, actor: "test",
      lines: [{ role: "bank", amountCents: 100 }, { role: "payable", amountCents: 100, vendorId: ids.supplier }],
    }));
    expect(entry?.lines.find((line) => line.role === "bank")?.accountId).toBe(operating.id);
  });

  it("posts inventory to a document override, then an updated default, and reconciles the historical accounts", async () => {
    const { admin, ids } = await sampleCompany();
    const db = testDb();
    const document = await db.transactionDocument.findUniqueOrThrow({ where: { eventType: "INVENTORY_ADJUSTMENT_GAIN" } });
    const opening = await db.account.findUniqueOrThrow({ where: { code: "1200" } });
    const gain = await db.account.findUniqueOrThrow({ where: { code: "4900" } });
    const found = ok(await admin.post("/api/accounts", { code: "1210", name: "Found inventory", type: "ASSET", normalSide: "DEBIT" })).body;
    const stock = ok(await admin.post("/api/accounts", { code: "1220", name: "New inventory default", type: "ASSET", normalSide: "DEBIT" })).body;
    const setOverride = (accountId: number | null) => admin.put(`/api/transaction-map/${document.id}`, {
      lines: [{ side: "DEBIT", role: "inventoryOnHand", label: "Inventory on hand", accountId }],
    });
    const adjust = (unitCostCents: number) => admin.post("/api/adjustments", {
      itemId: ids.widget, warehouseId: ids.warehouse, qty: 1, unitCostCents, reason: "found stock",
    });

    ok(await adjust(100));
    expect(ok(await admin.get("/api/books/check")).body.sound).toBe(true);
    ok(await admin.put("/api/posting-rules/inventoryOnHand", { accountId: stock.id }));
    for (const result of [await setOverride(gain.id), await admin.put("/api/posting-rules/inventoryOnHand", { accountId: gain.id })]) {
      expect(result).toMatchObject({ status: 409, body: { error: "Choose an asset account for inventory." } });
    }
    const saved = ok(await setOverride(found.id)).body;
    expect(saved.lines).toContainEqual(expect.objectContaining({ role: "inventoryOnHand", accountId: found.id }));
    ok(await adjust(200));

    const checked = ok(await admin.get("/api/books/check")).body;
    expect(checked).toMatchObject({ sound: true, problems: [], inventoryAccounts: [
      { accountId: opening.id, glCents: 100, stockCents: 100 },
      { accountId: found.id, glCents: 200, stockCents: 200 },
      { accountId: stock.id, glCents: 0, stockCents: 0 },
    ] });
    ok(await setOverride(null));
    ok(await adjust(300));
    const journalLines = await db.journalLine.findMany({ where: { role: "inventoryOnHand" }, orderBy: { id: "asc" } });
    expect(journalLines.map((line) => [line.accountId, line.amountCents])).toEqual([[opening.id, 100], [found.id, 200], [stock.id, 300]]);
    expect(ok(await admin.get("/api/books/check")).body).toMatchObject({
      sound: true,
      problems: [],
      figures: { inventoryGlCents: 600, inventoryStockCents: 600 },
      inventoryAccounts: [
        { accountId: opening.id, glCents: 100, stockCents: 100 },
        { accountId: found.id, glCents: 200, stockCents: 200 },
        { accountId: stock.id, glCents: 300, stockCents: 300 },
      ],
    });
  });

  it("refuses to post a NON_POSTING document before writing a journal entry", async () => {
    const { admin, ids } = await sampleCompany();
    const db = testDb();
    const document = await db.transactionDocument.findUniqueOrThrow({ where: { eventType: "BILL_PAYMENT" } });
    ok(await admin.put(`/api/transaction-map/${document.id}`, { class: "NON_POSTING" }));
    const before = await db.journalEntry.count();
    await expect(inTx(db, (tx) => postEntry(tx, {
      event: "BILL_PAYMENT", date: new Date(), sourceType: "TEST", sourceId: 1, actor: "test",
      lines: [{ role: "bank", amountCents: 100 }, { role: "payable", amountCents: 100, vendorId: ids.supplier }],
    }))).rejects.toThrow(/NON_POSTING/);
    expect(await db.journalEntry.count()).toBe(before);
  });

  it("has the database refuse an unbalanced entry even if code tried to write one", async () => {
    const db = await resetDb();
    const bank = await db.account.findUniqueOrThrow({ where: { code: "1000" } });
    await expect(
      db.journalEntry.create({
        data: { number: "JE-X", event: "TEST", date: new Date(), sourceType: "TEST", sourceId: 1, actor: "test", lines: { create: [{ accountId: bank.id, role: "bank", side: "DEBIT", amountCents: 5 }] } },
      }),
    ).rejects.toThrow(/does not balance/);
  });

  it("reverses an entry once, and the reversal nets it to zero", async () => {
    const { ids } = await sampleCompany();
    const db = testDb();
    const entry = await inTx(db, (tx) =>
      postEntry(tx, {
        event: "BILL_PAYMENT",
        date: new Date(),
        sourceType: "TEST",
        sourceId: 1,
        actor: "test",
        lines: [
          { role: "payable", amountCents: 100, vendorId: ids.supplier },
          { role: "bank", amountCents: 100 },
        ],
      }),
    );
    await inTx(db, (tx) => reverseEntry(tx, entry!.id, "test"));
    const sums = await db.journalLine.groupBy({ by: ["accountId", "side"], _sum: { amountCents: true } });
    const net = sums.reduce((s, r) => s + (r.side === "DEBIT" ? 1 : -1) * (r._sum.amountCents ?? 0), 0);
    expect(net).toBe(0);
    await expect(inTx(db, (tx) => reverseEntry(tx, entry!.id, "test"))).rejects.toThrow(/already been reversed/);
  });

  it("lets an admin repoint a role with history and refuses an inactive account", async () => {
    const { admin } = await sampleCompany();
    const operating = ok(await admin.post("/api/accounts", { code: "1010", name: "Operating account", type: "ASSET", normalSide: "DEBIT" })).body;
    ok(await admin.put("/api/posting-rules/bank", { accountId: operating.id }));
    const rules = ok(await admin.get("/api/posting-rules")).body as { role: string; account: { code: string }; changes: unknown[] }[];
    const bank = rules.find((r) => r.role === "bank")!;
    expect(bank.account.code).toBe("1010");
    expect(bank.changes).toHaveLength(1);
    const retired = ok(await admin.post("/api/accounts", { code: "5010", name: "Old COGS", type: "EXPENSE", normalSide: "DEBIT" })).body;
    ok(await admin.put(`/api/accounts/${retired.id}`, { isActive: false }));
    expect((await admin.put("/api/posting-rules/cogs", { accountId: retired.id })).status).toBe(400);
  });
});

describe("the books-sound check", () => {
  it("passes on a sound company and catches a planted mismatch (it can fail)", async () => {
    const { admin, ids } = await sampleCompany();
    ok(await admin.post("/api/setup/opening-stock", { lines: [{ itemId: ids.widget, warehouseId: ids.warehouse, qty: 2, unitCostCents: 55000 }] }));
    await expectBooksSound();
    await testDb().costPool.update({ where: { itemId: ids.widget }, data: { valueCents: 109999 } });
    const report = await checkBooks(testDb());
    expect(report.sound).toBe(false);
    expect(report.problems.join("\n")).toMatch(/inventory on hand is 110000 but its stock is valued at 109999/);
    await testDb().stockBalance.updateMany({ where: { itemId: ids.widget }, data: { onHand: 3 } });
    const second = await checkBooks(testDb());
    expect(second.problems.join("\n")).toMatch(/ON_HAND is 3 but the registers say 2/);
    expect(ok(await client().get("/api/books/check")).body.sound).toBe(false);
  });
});
