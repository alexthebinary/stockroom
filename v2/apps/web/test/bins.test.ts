import { describe, expect, it } from "vitest";
import {
  BIN_GROUPS,
  BIN_LABELS,
  binAmounts,
  defaultIssueType,
  defaultReceiptType,
  documentSource,
  documentTypeLabel,
  ISSUE_TYPE_LABEL,
  offerablePurchaseOrders,
  RECEIPT_TYPE_LABEL,
  sourceHref,
} from "../src/lib/bins";

describe("bin label map", () => {
  it("names the four bins under Inbound Inventory and Outbound Inventory", () => {
    expect(BIN_GROUPS.map((group) => group.label)).toEqual(["Inbound Inventory", "Outbound Inventory"]);
    expect(BIN_GROUPS[0]!.bins.map((kind) => BIN_LABELS[kind])).toEqual(["Vendor-Held", "Customer Returns Pending Receipt"]);
    expect(BIN_GROUPS[1]!.bins.map((kind) => BIN_LABELS[kind])).toEqual(["Customer Custodial", "Vendor Returns Pending Issue"]);
  });

  it("reads nested bins, flat fields, and zero when a bin is absent", () => {
    const amounts = binAmounts({
      bins: { VENDOR_HELD: { qty: 2, valueCents: 500 }, RETURN_INBOUND: 1 },
      custodial: 4,
      returnOutboundValueCents: 0,
    });
    expect(amounts.VENDOR_HELD).toEqual({ qty: 2, valueCents: 500 });
    expect(amounts.RETURN_INBOUND).toEqual({ qty: 1 });
    expect(amounts.CUSTODIAL).toEqual({ qty: 4, valueCents: undefined });
    expect(amounts.RETURN_OUTBOUND).toEqual({ qty: 0, valueCents: 0 });
    expect(binAmounts(undefined).VENDOR_HELD.qty).toBe(0);
  });
});

describe("document type default", () => {
  it("picks the type with pending work, and purchase orders or sales when both or neither", () => {
    expect(defaultReceiptType(false, true)).toBe("CUSTOMER_RETURN_RECEIPT");
    expect(defaultReceiptType(true, true)).toBe("PO_RECEIPT");
    expect(defaultReceiptType(true, false)).toBe("PO_RECEIPT");
    expect(defaultReceiptType(false, false)).toBe("PO_RECEIPT");
    expect(defaultIssueType(false, true)).toBe("VENDOR_RETURN_ISSUE");
    expect(defaultIssueType(true, true)).toBe("SALES_SHIPMENT");
    expect(defaultIssueType(false, false)).toBe("SALES_SHIPMENT");
  });

  it("maps a type to its label and falls back when type and source are absent", () => {
    expect(documentTypeLabel({ type: "CUSTOMER_RETURN_RECEIPT" }, "PO_RECEIPT")).toBe(RECEIPT_TYPE_LABEL.CUSTOMER_RETURN_RECEIPT);
    expect(documentTypeLabel({ po: { id: 3, number: "PO-00003" } }, "PO_RECEIPT")).toBe("Purchase Order Receipt");
    expect(documentTypeLabel({ vendor: { name: "Acme" } }, "SALES_SHIPMENT")).toBe(ISSUE_TYPE_LABEL.VENDOR_RETURN_ISSUE);
    expect(documentTypeLabel({ order: { id: 8, number: "SO-00008" } }, "SALES_SHIPMENT")).toBe("Sales Shipment");
    expect(documentSource({ po: { id: 3, number: "PO-00003" } })).toEqual({ kind: "PO", id: 3, number: "PO-00003" });
    expect(sourceHref({ kind: "SO", id: 8, number: "SO-00008" })).toBe("/sales/orders/8");
    expect(sourceHref({ kind: "VENDOR_CREDIT", id: 4, number: "VC-00004", billId: 9 })).toBe("/bills/9");
  });
});

describe("billed purchase orders", () => {
  const line = (outstanding: number, extra: Record<string, number> = {}) => ({ id: 1, outstanding, ...extra });

  it("offers a posted bill's outstanding units and hides an unbilled order", () => {
    const orders = offerablePurchaseOrders([
      { id: 1, billingStatus: "NOT_BILLED", lines: [line(5)] },
      { id: 2, billingStatus: "DRAFT", lines: [line(5)] },
      { id: 3, billingStatus: "BILLED", lines: [line(4), line(0)] },
    ]);
    expect(orders.map((order) => order.id)).toEqual([3]);
    expect(orders[0]!.lines).toEqual([line(4)]);
  });

  it("uses billed-not-received when the API sends it", () => {
    const orders = offerablePurchaseOrders([
      { id: 1, billingStatus: "NOT_BILLED", lines: [line(9, { billedNotReceived: 2 })] },
      { id: 2, billingStatus: "BILLED", lines: [line(9, { qtyBilled: 3, qtyReceived: 3 })] },
    ]);
    expect(orders.map((order) => order.id)).toEqual([1]);
    expect(orders[0]!.lines[0]!.outstanding).toBe(2);
  });
});
