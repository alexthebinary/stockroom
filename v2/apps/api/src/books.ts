import { DEFAULT_ROLE_ACCOUNTS, INVENTORY_ROLES, isInventoryRole, State, type InventoryRole } from "@pi/domain";
import type { Db, Tx } from "./db";
import { salesReturnPending } from "./stock";

/**
 * Is everything consistent? Run after every test scenario, on demand from the
 * admin home, and before a month is closed. Each check compares two records
 * that are written by different code, so a bug in either shows up here.
 */
export type BooksReport = {
  sound: boolean;
  problems: string[];
  figures: {
    debitsCents: number;
    creditsCents: number;
    onHandGlCents: number;
    onHandPoolCents: number;
    inboundGlCents: number;
    inboundOpenCents: number;
    outboundGlCents: number;
    outboundOpenCents: number;
    payableGlCents: number;
    payableOpenCents: number;
    inventoryGlCents: number;
    inventoryStockCents: number;
  };
  inventoryAccounts: { accountId: number; code: string; glCents: number; stockCents: number }[];
};

export async function checkBooks(db: Db): Promise<BooksReport> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return checkSnapshot(tx);
  }, { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 30_000 });
}

async function checkSnapshot(db: Tx): Promise<BooksReport> {
  const problems: string[] = [];
  const rules = new Map((await db.postingRule.findMany()).map((r) => [r.role, r.accountId]));

  const lines = await db.journalLine.findMany({ orderBy: { id: "asc" }, select: { accountId: true, role: true, side: true, amountCents: true, itemId: true, poLineId: true, soLineId: true, vendorId: true } });

  // 1. Trial balance.
  const debitsCents = lines.filter((l) => l.side === "DEBIT").reduce((s, l) => s + l.amountCents, 0);
  const creditsCents = lines.filter((l) => l.side === "CREDIT").reduce((s, l) => s + l.amountCents, 0);
  if (debitsCents !== creditsCents) problems.push(`Trial balance is off: debits ${debitsCents} ≠ credits ${creditsCents}`);

  // 2. The on-hand inventory account covers the cost pools and owned returns waiting at the dock.
  const glByItem = new Map<number, number>();
  for (const l of lines.filter((l) => l.role === "inventoryOnHand")) {
    if (l.itemId == null) problems.push("An inventory on-hand line has no item");
    else glByItem.set(l.itemId, (glByItem.get(l.itemId) ?? 0) + signed(l));
  }
  // A warehouse receipt changes where the inventory sits. For the location
  // check, apply that transfer from the lot register without making a GL entry.
  const transfers = await db.$queryRaw<{ itemId: number; poLineId: number; valueCents: number }[]>`
    SELECT lot."itemId", lot."poLineId", SUM(lot."valueCents")::float8 AS "valueCents"
    FROM "InventoryLot" lot JOIN "VendorBill" bill ON bill."id" = lot."sourceId"
    WHERE lot."receiptNonPosting" AND bill."status" = ${State.bill.POSTED}
    GROUP BY lot."itemId", lot."poLineId"`;
  for (const transfer of transfers) {
    glByItem.set(transfer.itemId, (glByItem.get(transfer.itemId) ?? 0) + transfer.valueCents);
  }
  const pools = await db.costPool.findMany();
  const balances = await db.stockBalance.findMany();
  const custody = await db.systemStockBalance.findMany({ where: { kind: "CUSTODIAL" } });
  const transferTransit = await db.systemStockBalance.groupBy({ by: ["itemId"], where: { kind: "TRANSFER_IN_TRANSIT" }, _sum: { qty: true } });
  const inboundReturns = await db.$queryRaw<{
    itemId: number; warehouseId: number; qty: number; qtyFromCustody: number; qtyReceived: number; costCents: number;
  }[]>`
    SELECT invoice."itemId", doc."warehouseId", line."qty", line."qtyFromCustody", line."qtyReceived", line."costCents"
    FROM "SalesReturnLine" line
    JOIN "SalesReturn" doc ON doc."id" = line."salesReturnId"
    JOIN "CustomerInvoiceLine" invoice ON invoice."id" = line."invoiceLineId"
    WHERE doc."status" = ${State.salesReturn.POSTED} AND line."qty" > line."qtyFromCustody" + line."qtyReceived"`;
  const stockByItem = new Map(pools.map((pool) => [pool.itemId, pool.valueCents]));
  for (const line of inboundReturns) addCents(stockByItem, line.itemId, salesReturnPending(line).valueCents);
  const itemIds = new Set([...glByItem.keys(), ...stockByItem.keys()]);
  for (const itemId of itemIds) {
    const gl = glByItem.get(itemId) ?? 0;
    const pool = pools.find((p) => p.itemId === itemId);
    const stockCents = stockByItem.get(itemId) ?? 0;
    if (gl !== stockCents) problems.push(`Item ${itemId}: inventory on hand is ${gl} but its stock is valued at ${stockCents}`);
    const onHand = balances.filter((b) => b.itemId === itemId).reduce((s, b) => s + b.onHand, 0);
    const awaitingInvoice = custody.filter((balance) => balance.itemId === itemId).reduce((sum, balance) => sum + balance.uncostedQty, 0);
    const inTransfer = transferTransit.find((balance) => balance.itemId === itemId)?._sum.qty ?? 0;
    if (onHand + awaitingInvoice + inTransfer !== (pool?.qty ?? 0)) problems.push(`Item ${itemId}: ${onHand} on hand, ${awaitingInvoice} shipped before invoicing, and ${inTransfer} in warehouse transfer but ${pool?.qty ?? 0} units are costed`);
  }

  // 3. Inventory in transit equals what bills charged and has not landed, PO line by PO line.
  const glByPoLine = new Map<number, number>();
  for (const l of lines.filter((l) => l.role === "inventoryInbound")) {
    if (l.poLineId == null) problems.push("An inventory in-transit line has no PO line");
    else glByPoLine.set(l.poLineId, (glByPoLine.get(l.poLineId) ?? 0) + signed(l));
  }
  for (const transfer of transfers) {
    glByPoLine.set(transfer.poLineId, (glByPoLine.get(transfer.poLineId) ?? 0) - transfer.valueCents);
  }
  const poLines = await db.purchaseOrderLine.findMany({ select: { id: true, inboundCents: true } });
  for (const line of poLines) {
    const gl = glByPoLine.get(line.id) ?? 0;
    if (gl !== line.inboundCents) problems.push(`PO line ${line.id}: inventory in transit is ${gl} but ${line.inboundCents} is billed and not yet landed`);
    if (line.inboundCents < 0) problems.push(`PO line ${line.id}: inbound value is negative`);
  }

  // 3b. Inventory shipped but not yet invoiced equals the cost still on each sales order line.
  const glBySoLine = new Map<number, number>();
  for (const l of lines.filter((l) => l.role === "inventoryOutbound")) {
    if (l.itemId == null) problems.push("An inventory shipped line has no item");
    if (l.soLineId == null) problems.push("An inventory shipped line has no sales order line");
    else glBySoLine.set(l.soLineId, (glBySoLine.get(l.soLineId) ?? 0) + signed(l));
  }
  const soLines = await db.salesOrderLine.findMany({
    where: { salesOrder: { OR: [{ billAndHold: false }, { billAndHold: null }] } },
    select: { id: true, qtyShipped: true, qtyCosted: true, shippedValueCents: true, cogsCents: true },
  });
  const outboundOf = (line: { shippedValueCents: number; cogsCents: number }) => line.shippedValueCents - line.cogsCents;
  const soLineIds = new Set(soLines.map((line) => line.id));
  for (const line of soLines) {
    const gl = glBySoLine.get(line.id) ?? 0;
    const outbound = outboundOf(line);
    if (gl !== outbound) problems.push(`SO line ${line.id}: inventory shipped, not yet invoiced is ${gl} but ${outbound} is the cost of units shipped and not yet invoiced`);
    if (outbound < 0) problems.push(`SO line ${line.id}: inventory shipped, not yet invoiced is negative`);
    if (line.qtyCosted < 0) problems.push(`SO line ${line.id}: costed quantity is negative`);
    if (line.qtyCosted > line.qtyShipped) problems.push(`SO line ${line.id}: ${line.qtyCosted} units are costed but only ${line.qtyShipped} have shipped`);
    if (line.qtyCosted === line.qtyShipped && outbound !== 0) problems.push(`SO line ${line.id}: every shipped unit is costed but ${outbound} remains in inventory shipped, not yet invoiced`);
  }
  for (const [id, gl] of glBySoLine) {
    if (!soLineIds.has(id) && gl !== 0) problems.push(`Sales order line ${id} is on an inventory shipped line but does not exist`);
  }

  // Vendor-held value is included in inbound. Customer custodial units are
  // quantity-only, with pre-invoice cost still in the pool.
  const stockByRole: Record<InventoryRole, Map<number, number>> = {
    inventoryOnHand: new Map(stockByItem),
    inventoryInbound: new Map(poLines.map((line) => [line.id, line.inboundCents])),
    inventoryOutbound: new Map(soLines.map((line) => [line.id, outboundOf(line)])),
  };
  for (const { itemId, poLineId, valueCents } of transfers) {
    // A non-posting receipt leaves the dollars in their original inbound account.
    addCents(stockByRole.inventoryOnHand, itemId, -valueCents);
    addCents(stockByRole.inventoryInbound, poLineId, valueCents);
  }
  const inventoryAccounts = await reconcileInventoryAccounts(db, lines, rules, stockByRole, problems);
  const inventoryGlCents = inventoryAccounts.reduce((total, account) => total + account.glCents, 0);
  const inventoryStockCents = INVENTORY_ROLES.reduce((total, role) => total + sum(stockByRole[role]), 0);
  if (inventoryGlCents !== inventoryStockCents) {
    problems.push(`Inventory accounts total ${inventoryGlCents} but stock is valued at ${inventoryStockCents}`);
  }

  // 4. Stock balances equal the unit registers.
  const movements = await db.stockMovement.groupBy({ by: ["itemId", "warehouseId", "bucket"], _sum: { qtyDelta: true } });
  for (const b of balances) {
    for (const [bucket, qty] of [
      ["ON_HAND", b.onHand],
      ["HELD", b.held],
    ] as const) {
      const registered = movements.find((m) => m.itemId === b.itemId && m.warehouseId === b.warehouseId && m.bucket === bucket)?._sum.qtyDelta ?? 0;
      if (registered !== qty) problems.push(`Item ${b.itemId} at warehouse ${b.warehouseId}: ${bucket} is ${qty} but the registers say ${registered}`);
    }
  }

  // Customer custody is independent of physical stock and the inventory asset.
  const custodyOrders = await db.salesOrderLine.findMany({
    where: { salesOrder: { billAndHold: true } },
    include: { salesOrder: { select: { warehouseId: true } } },
  });
  const custodyKey = (itemId: number, warehouseId: number) => `${itemId}/${warehouseId}`;
  const expectedCustody = new Map<string, { qty: number; uncostedQty: number }>();
  for (const line of custodyOrders) {
    const key = custodyKey(line.itemId, line.salesOrder.warehouseId);
    const balance = expectedCustody.get(key) ?? { qty: 0, uncostedQty: 0 };
    balance.qty += line.qtyInvoiced - line.qtyShipped + 2 * line.preInvoiceShippedQty;
    balance.uncostedQty += line.preInvoiceShippedQty;
    expectedCustody.set(key, balance);
  }
  const actualCustody = new Map(custody.map((balance) => [custodyKey(balance.itemId, balance.warehouseId), balance]));
  for (const key of new Set([...expectedCustody.keys(), ...actualCustody.keys()])) {
    const expected = expectedCustody.get(key);
    const actual = actualCustody.get(key);
    if ((expected?.qty ?? 0) !== (actual?.qty ?? 0) || (expected?.uncostedQty ?? 0) !== (actual?.uncostedQty ?? 0)) {
      problems.push(`Item/warehouse ${key}: customer custodial stock does not match sales orders`);
    }
  }

  const vendorHeld = await db.systemStockBalance.findMany({ where: { kind: "VENDOR_HELD" } });
  const pendingBills = await db.$queryRaw<{ itemId: number; warehouseId: number; qty: number }[]>`
    SELECT line."itemId", po."warehouseId",
           SUM(line."qty" - COALESCE(landed.qty, 0) - COALESCE(returned.qty, 0))::float8 AS qty
    FROM "VendorBillLine" line
    JOIN "VendorBill" bill ON bill."id" = line."billId"
    JOIN "PurchaseOrder" po ON po."id" = bill."poId"
    LEFT JOIN LATERAL (
      SELECT SUM("qtyIn") AS qty FROM "InventoryLot" WHERE "billLineId" = line."id"
    ) landed ON true
    LEFT JOIN LATERAL (
      SELECT SUM("qty") AS qty FROM "VendorCreditLine" WHERE "billLineId" = line."id" AND "received" = false
    ) returned ON true
    WHERE line."vendorHeld" AND bill."status" = ${State.bill.POSTED}
    GROUP BY line."itemId", po."warehouseId"`;
  const actualVendorHeld = new Map(vendorHeld.map((balance) => [custodyKey(balance.itemId, balance.warehouseId), balance.qty]));
  const expectedVendorHeld = new Map(pendingBills.map((balance) => [custodyKey(balance.itemId, balance.warehouseId), balance.qty]));
  for (const key of new Set([...actualVendorHeld.keys(), ...expectedVendorHeld.keys()])) {
    if ((actualVendorHeld.get(key) ?? 0) !== (expectedVendorHeld.get(key) ?? 0)) {
      problems.push(`Item/warehouse ${key}: Vendor-Held stock does not match vendor bills`);
    }
  }

  const returnBins = await db.systemStockBalance.findMany({ where: { kind: { in: ["RETURN_INBOUND", "RETURN_OUTBOUND"] } } });
  const outboundReturns = await db.$queryRaw<{ itemId: number; warehouseId: number; qty: number }[]>`
    SELECT line."itemId", po."warehouseId", SUM(line."qty" - line."qtyIssued")::float8 AS qty
    FROM "VendorCreditLine" line
    JOIN "VendorCredit" doc ON doc."id" = line."creditId"
    JOIN "PurchaseOrderLine" po_line ON po_line."id" = line."poLineId"
    JOIN "PurchaseOrder" po ON po."id" = po_line."poId"
    WHERE doc."kind" = 'RETURN' AND line."received" AND line."qty" > line."qtyIssued"
    GROUP BY line."itemId", po."warehouseId"`;
  const expectedReturns = {
    RETURN_INBOUND: inboundReturns.map((line) => ({ ...line, qty: salesReturnPending(line).qty })),
    RETURN_OUTBOUND: outboundReturns,
  };
  for (const [kind, expectedLines] of Object.entries(expectedReturns)) {
    const expected = new Map<string, number>();
    for (const { itemId, warehouseId, qty } of expectedLines) {
      const key = custodyKey(itemId, warehouseId);
      expected.set(key, (expected.get(key) ?? 0) + qty);
    }
    const actual = new Map(returnBins.filter((bin) => bin.kind === kind).map((bin) => [custodyKey(bin.itemId, bin.warehouseId), bin.qty]));
    for (const key of new Set([...expected.keys(), ...actual.keys()])) {
      const pending = expected.get(key) ?? 0;
      const qty = actual.get(key) ?? 0;
      if (pending !== qty) problems.push(`Item/warehouse ${key}: ${kind} is ${qty} but ${pending} units are pending on returns`);
    }
  }

  // 5. Accounts Payable equals open bills, vendor by vendor.
  const glByVendor = new Map<number, number>();
  for (const l of lines.filter((l) => l.role === "payable")) {
    if (l.vendorId == null) problems.push("An Accounts Payable line has no vendor");
    else glByVendor.set(l.vendorId, (glByVendor.get(l.vendorId) ?? 0) - signed(l));
  }
  const bills = await db.vendorBill.findMany({ where: { status: State.bill.POSTED }, select: { vendorId: true, totalCents: true, paidCents: true, creditedCents: true } });
  const openByVendor = new Map<number, number>();
  for (const b of bills) openByVendor.set(b.vendorId!, (openByVendor.get(b.vendorId!) ?? 0) + b.totalCents - b.paidCents - b.creditedCents);
  for (const vendorId of new Set([...glByVendor.keys(), ...openByVendor.keys()])) {
    const gl = glByVendor.get(vendorId) ?? 0;
    const open = openByVendor.get(vendorId) ?? 0;
    if (gl !== open) problems.push(`Vendor ${vendorId}: Accounts Payable is ${gl} but open bills total ${open}`);
  }

  return {
    sound: problems.length === 0,
    problems,
    inventoryAccounts,
    figures: {
      debitsCents,
      creditsCents,
      onHandGlCents: sum(glByItem),
      onHandPoolCents: sum(stockByItem),
      inboundGlCents: sum(glByPoLine),
      inboundOpenCents: poLines.reduce((s, l) => s + l.inboundCents, 0),
      outboundGlCents: sum(glBySoLine),
      outboundOpenCents: soLines.reduce((s, l) => s + outboundOf(l), 0),
      payableGlCents: sum(glByVendor),
      payableOpenCents: sum(openByVendor),
      inventoryGlCents,
      inventoryStockCents,
    },
  };
}

const sum = (amounts: Map<number, number>) => [...amounts.values()].reduce((total, amount) => total + amount, 0);
const signed = (line: { side: string; amountCents: number }) => line.side === "DEBIT" ? line.amountCents : -line.amountCents;

function addCents(amounts: Map<number, number>, id: number, amount: number) {
  amounts.set(id, (amounts.get(id) ?? 0) + amount);
}

async function reconcileInventoryAccounts(
  db: Tx,
  lines: { role: string; accountId: number; itemId: number | null; poLineId: number | null; soLineId: number | null; side: string; amountCents: number }[],
  rules: Map<string, number>,
  stockByRole: Record<InventoryRole, Map<number, number>>,
  problems: string[],
): Promise<BooksReport["inventoryAccounts"]> {
  const historical = {
    inventoryOnHand: new Map<number, Map<number, number>>(),
    inventoryInbound: new Map<number, Map<number, number>>(),
    inventoryOutbound: new Map<number, Map<number, number>>(),
  };
  const dimension = { inventoryOnHand: "itemId", inventoryInbound: "poLineId", inventoryOutbound: "soLineId" } as const;
  const actual = new Map<number, number>();
  const otherRoles = new Map<number, number>();
  for (const line of lines) {
    const { role, accountId } = line;
    if (!isInventoryRole(role)) {
      addCents(otherRoles, accountId, signed(line));
      continue;
    }
    addCents(actual, accountId, signed(line));
    const id = line[dimension[role]];
    if (id == null) continue; // Reported by the role checks above.
    const byAccount = historical[role].get(id) ?? new Map<number, number>();
    addCents(byAccount, accountId, signed(line));
    historical[role].set(id, byAccount);
  }

  const expected = new Map<number, number>();
  for (const role of INVENTORY_ROLES) {
    const stock = stockByRole[role];
    for (const id of new Set([...stock.keys(), ...historical[role].keys()])) {
      const accounts = historical[role].get(id);
      const stockCents = stock.get(id) ?? 0;
      // Stock registers carry no account. Preserve the signed historical split,
      // and put an unmatched remainder on a historical account for the diagnostic.
      // The independent item/PO/SO checks above identify the dimension at fault.
      const accountId = accounts?.keys().next().value ?? rules.get(role);
      if (accountId == null) continue;
      for (const [historicalAccountId, glCents] of accounts ?? []) addCents(expected, historicalAccountId, glCents);
      addCents(expected, accountId, stockCents - (accounts ? sum(accounts) : 0));
    }
  }

  const overrides = await db.transactionMapLine.findMany({
    where: { role: { in: [...INVENTORY_ROLES] }, accountId: { not: null }, document: { builtIn: true } },
    select: { accountId: true },
  });
  const accountIds = new Set([...actual.keys(), ...expected.keys(), ...overrides.map((line) => line.accountId!)]);
  for (const role of INVENTORY_ROLES) {
    const id = rules.get(role);
    if (id != null) accountIds.add(id);
  }
  const reservedCode = DEFAULT_ROLE_ACCOUNTS.inventoryOnHand;
  const accounts = await db.account.findMany({ where: { OR: [{ code: reservedCode }, { id: { in: [...accountIds] } }] }, orderBy: { code: "asc" } });
  return accounts.map(({ id, code, type }) => {
    const glCents = actual.get(id) ?? 0;
    const stockCents = expected.get(id) ?? 0;
    if (type !== "ASSET") problems.push(`Inventory account ${code} must be an asset account`);
    if (glCents !== stockCents) problems.push(`Inventory account ${code}: inventory balance is ${glCents} but stock is valued at ${stockCents}`);
    const otherCents = otherRoles.get(id) ?? 0;
    if (code === reservedCode && otherCents !== 0) {
      problems.push(`Inventory account ${code}: non-inventory postings have a balance of ${otherCents}`);
    }
    return { accountId: id, code, glCents, stockCents };
  });
}
