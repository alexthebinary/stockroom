// A non-null TransactionMapLine account overrides the PostingRule; null does not.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { inTx } from "../../src/db";
import { postEntry, reverseEntry } from "../../src/ledger";
import { expectBooksSound, ok, sampleCompany, testDb } from "../helpers";

const DATE = new Date(Date.UTC(2026, 10, 29));

describe("postEntry", () => {
  it("TransactionMapLine override beats PostingRule default", async () => {
    const RUNS = Number(process.env.PI_PROPERTY_RUNS ?? 300);
    const { admin, ids } = await sampleCompany();
    const db = testDb();
    const mapCash = ok(await admin.post("/api/accounts", { code: "1011", name: "Map cash", type: "ASSET", normalSide: "DEBIT" })).body;
    const ruleCash = ok(await admin.post("/api/accounts", { code: "1012", name: "Rule cash", type: "ASSET", normalSide: "DEBIT" })).body;
    expect(mapCash.id).not.toBe(ruleCash.id);
    ok(await admin.put("/api/posting-rules/bank", { accountId: ruleCash.id }));

    const { documents } = ok(await admin.get("/api/transaction-map")).body;
    const payment = documents.find((document: { name: string }) => document.name === "Vendor Bill Payment");
    ok(await admin.put(`/api/transaction-map/${payment.id}`, {
      lines: [{ side: "CREDIT", role: "bank", label: "Bank", accountId: mapCash.id }],
    }));

    const amounts = fc.sample(fc.integer({ min: 1, max: Math.max(RUNS, 1) }), { numRuns: RUNS, seed: 1129 });
    for (let i = 0; i < RUNS; i++) {
      const amountCents = amounts[i] ?? i + 1;
      await inTx(db, (tx) => postEntry(tx, {
        event: "BILL_PAYMENT",
        date: DATE,
        sourceType: "PROP_MAP",
        sourceId: i + 1,
        actor: "prop",
        lines: [
          { role: "bank", amountCents },
          { role: "payable", amountCents, vendorId: ids.supplier },
        ],
      }));
    }

    const bankLines = await db.journalLine.findMany({
      where: { role: "bank", entry: { sourceType: "PROP_MAP", sourceId: { lte: RUNS } } },
    });
    expect(bankLines).toHaveLength(RUNS);
    for (const line of bankLines) {
      expect(line.accountId).toBe(mapCash.id);
      expect(line.accountId).not.toBe(ruleCash.id);
    }

    ok(await admin.put(`/api/transaction-map/${payment.id}`, {
      lines: [{ side: "CREDIT", role: "bank", label: "Bank", accountId: null }],
    }));
    const cleared = await inTx(db, (tx) => postEntry(tx, {
      event: "BILL_PAYMENT",
      date: DATE,
      sourceType: "PROP_MAP",
      sourceId: RUNS + 1,
      actor: "prop",
      lines: [
        { role: "bank", amountCents: 1 },
        { role: "payable", amountCents: 1, vendorId: ids.supplier },
      ],
    }));
    expect(cleared?.lines.find((line) => line.role === "bank")?.accountId).toBe(ruleCash.id);

    const posted = await db.journalEntry.findMany({ where: { sourceType: "PROP_MAP" }, select: { id: true } });
    for (const entry of posted) await inTx(db, (tx) => reverseEntry(tx, entry.id, "prop", DATE));

    const overrideInventory = ok(await admin.post("/api/accounts", { code: "1211", name: "Override inventory", type: "ASSET", normalSide: "DEBIT" })).body;
    const ruleInventory = ok(await admin.post("/api/accounts", { code: "1212", name: "Rule inventory", type: "ASSET", normalSide: "DEBIT" })).body;
    ok(await admin.put("/api/posting-rules/inventoryOnHand", { accountId: ruleInventory.id }));
    const gain = await db.transactionDocument.findUniqueOrThrow({ where: { eventType: "INVENTORY_ADJUSTMENT_GAIN" } });
    const setOverride = (accountId: number | null) => admin.put(`/api/transaction-map/${gain.id}`, {
      lines: [{ side: "DEBIT", role: "inventoryOnHand", label: "Inventory on hand", accountId }],
    });
    const adjust = (unitCostCents: number) => admin.post("/api/adjustments", {
      itemId: ids.widget, warehouseId: ids.warehouse, qty: 1, unitCostCents, reason: "found stock",
    });

    ok(await setOverride(overrideInventory.id));
    ok(await adjust(100));
    expect((await db.postingRule.findUniqueOrThrow({ where: { role: "inventoryOnHand" } })).accountId).toBe(ruleInventory.id);
    expect(await db.journalLine.findMany({ where: { role: "inventoryOnHand" }, orderBy: { id: "asc" } })).toMatchObject([
      { accountId: overrideInventory.id, amountCents: 100 },
    ]);

    ok(await setOverride(null));
    ok(await adjust(200));
    expect(await db.journalLine.findMany({ where: { role: "inventoryOnHand" }, orderBy: { id: "asc" } })).toMatchObject([
      { accountId: overrideInventory.id, amountCents: 100 },
      { accountId: ruleInventory.id, amountCents: 200 },
    ]);
    await expectBooksSound();
  }, 180_000);
});
