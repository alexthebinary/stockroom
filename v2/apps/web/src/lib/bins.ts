/** Display names for the four virtual bins. Internal kinds stay as they are. */

export const BIN_KINDS = ["VENDOR_HELD", "RETURN_INBOUND", "CUSTODIAL", "RETURN_OUTBOUND"] as const;
export type BinKind = (typeof BIN_KINDS)[number];

export const BIN_LABELS: Record<BinKind, string> = {
  VENDOR_HELD: "Vendor-Held",
  RETURN_INBOUND: "Customer Returns Pending Receipt",
  CUSTODIAL: "Customer Custodial",
  RETURN_OUTBOUND: "Vendor Returns Pending Issue",
};

export const BIN_GROUPS = [
  { id: "inbound", label: "Inbound Inventory", bins: ["VENDOR_HELD", "RETURN_INBOUND"] as const },
  { id: "outbound", label: "Outbound Inventory", bins: ["CUSTODIAL", "RETURN_OUTBOUND"] as const },
] as const;

export type BinAmount = { qty: number; valueCents?: number };

const FLAT_QTY: Record<BinKind, string> = {
  VENDOR_HELD: "vendorHeld",
  RETURN_INBOUND: "returnInbound",
  CUSTODIAL: "custodial",
  RETURN_OUTBOUND: "returnOutbound",
};

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Qty (and value, when the row carries one) for each bin. Missing fields are zero. */
export function binAmounts(row: object | null | undefined): Record<BinKind, BinAmount> {
  const record = (row ?? {}) as Record<string, unknown>;
  const nested = record.bins && typeof record.bins === "object" ? (record.bins as Record<string, unknown>) : {};
  const read = (kind: BinKind): BinAmount => {
    const fromBins = nested[kind] ?? record[kind];
    if (typeof fromBins === "number") return { qty: fromBins };
    if (fromBins && typeof fromBins === "object") {
      const body = fromBins as { qty?: unknown; valueCents?: unknown };
      const qty = finite(body.qty);
      const valueCents = finite(body.valueCents);
      if (qty != null || valueCents != null) return { qty: qty ?? 0, valueCents };
    }
    return { qty: finite(record[FLAT_QTY[kind]]) ?? 0, valueCents: finite(record[`${FLAT_QTY[kind]}ValueCents`]) };
  };
  return {
    VENDOR_HELD: read("VENDOR_HELD"),
    RETURN_INBOUND: read("RETURN_INBOUND"),
    CUSTODIAL: read("CUSTODIAL"),
    RETURN_OUTBOUND: read("RETURN_OUTBOUND"),
  };
}

export function binsListed(row: object | null | undefined): boolean {
  const amounts = binAmounts(row);
  return BIN_KINDS.some((kind) => amounts[kind].qty !== 0 || amounts[kind].valueCents != null);
}

export type ReceiptType = "PO_RECEIPT" | "CUSTOMER_RETURN_RECEIPT";
export type IssueType = "SALES_SHIPMENT" | "VENDOR_RETURN_ISSUE";
export type DocumentType = ReceiptType | IssueType;

export const RECEIPT_TYPE_LABEL: Record<ReceiptType, string> = {
  PO_RECEIPT: "Purchase Order Receipt",
  CUSTOMER_RETURN_RECEIPT: "Customer Return Receipt",
};

export const ISSUE_TYPE_LABEL: Record<IssueType, string> = {
  SALES_SHIPMENT: "Sales Shipment",
  VENDOR_RETURN_ISSUE: "Vendor Return Issue",
};

const RECEIPT_TYPES = new Set<string>(Object.keys(RECEIPT_TYPE_LABEL));
const ISSUE_TYPES = new Set<string>(Object.keys(ISSUE_TYPE_LABEL));

/**
 * The type that has work waiting. Purchase orders and sales shipments win when
 * both types have work, and when neither does.
 */
export function defaultReceiptType(poPending: boolean, customerReturnPending: boolean): ReceiptType {
  if (customerReturnPending && !poPending) return "CUSTOMER_RETURN_RECEIPT";
  return "PO_RECEIPT";
}

export function defaultIssueType(salesPending: boolean, vendorReturnPending: boolean): IssueType {
  if (vendorReturnPending && !salesPending) return "VENDOR_RETURN_ISSUE";
  return "SALES_SHIPMENT";
}

export type SourceKind = "PO" | "SALES_RETURN" | "SO" | "VENDOR_CREDIT";
export type DocSource = { kind: SourceKind; id: number; number: string; billId?: number };

const SOURCE_KINDS = new Set<string>(["PO", "SALES_RETURN", "SO", "VENDOR_CREDIT"]);

export function sourceHref(source: DocSource): string {
  switch (source.kind) {
    case "PO":
      return `/orders/${source.id}`;
    case "SALES_RETURN":
      return `/sales/returns/${source.id}`;
    case "SO":
      return `/sales/orders/${source.id}`;
    case "VENDOR_CREDIT":
      return source.billId != null ? `/bills/${source.billId}` : `/bills?credit=${source.id}`;
  }
}

export type LooseDocument = {
  type?: string | null;
  source?: { kind?: string; id?: number; number?: string; billId?: number } | null;
  po?: { id: number; number: string } | null;
  order?: { id: number; number: string } | null;
  return?: { id: number; number: string } | null;
  credit?: { id: number; number: string; billId?: number } | null;
  vendor?: { id?: number; name?: string } | null;
};

export function documentType(row: LooseDocument, fallback: DocumentType): DocumentType {
  if (row.type && (RECEIPT_TYPES.has(row.type) || ISSUE_TYPES.has(row.type))) return row.type as DocumentType;
  if (row.return) return "CUSTOMER_RETURN_RECEIPT";
  if (row.credit || (row.vendor && !row.order && !row.po)) return "VENDOR_RETURN_ISSUE";
  if (row.order) return "SALES_SHIPMENT";
  if (row.po) return "PO_RECEIPT";
  return fallback;
}

export function documentTypeLabel(row: LooseDocument, fallback: DocumentType): string {
  const type = documentType(row, fallback);
  return type in RECEIPT_TYPE_LABEL ? RECEIPT_TYPE_LABEL[type as ReceiptType] : ISSUE_TYPE_LABEL[type as IssueType];
}

export function documentSource(row: LooseDocument): DocSource | null {
  const source = row.source;
  if (source && source.kind && SOURCE_KINDS.has(source.kind) && typeof source.id === "number" && typeof source.number === "string") {
    return { kind: source.kind as SourceKind, id: source.id, number: source.number, billId: source.billId };
  }
  if (row.po) return { kind: "PO", id: row.po.id, number: row.po.number };
  if (row.return) return { kind: "SALES_RETURN", id: row.return.id, number: row.return.number };
  if (row.order) return { kind: "SO", id: row.order.id, number: row.order.number };
  if (row.credit) return { kind: "VENDOR_CREDIT", id: row.credit.id, number: row.credit.number, billId: row.credit.billId };
  return null;
}

export type ExpectedLine = {
  outstanding: number;
  qtyBilled?: number;
  qtyReceived?: number;
  qtyOrdered?: number;
  billedNotReceived?: number;
};

/** Units on a line that a posted bill covers and a receipt has not taken. Null when the row does not say. */
export function lineBilledWaiting(line: ExpectedLine): number | null {
  if (finite(line.billedNotReceived) != null) return Math.max(0, Math.trunc(line.billedNotReceived!));
  if (finite(line.qtyBilled) == null) return null;
  const received = finite(line.qtyReceived) ?? (finite(line.qtyOrdered) != null ? line.qtyOrdered! - line.outstanding : null);
  if (received == null) return null;
  return Math.max(0, Math.trunc(line.qtyBilled! - received));
}

/**
 * Purchase orders the dock may receive. A line quantity wins when the API sends
 * billed-not-received (or qty billed and qty received). Otherwise only a posted
 * bill (billing status BILLED) with units still outstanding is offered.
 */
export function offerablePurchaseOrders<T extends { billingStatus?: string; lines: ExpectedLine[] }>(orders: T[]): T[] {
  const offered: T[] = [];
  for (const order of orders) {
    const known = order.lines.map((line) => ({ line, waiting: lineBilledWaiting(line) }));
    const anyKnown = known.some((entry) => entry.waiting != null);
    const lines = known.flatMap(({ line, waiting }) => {
      if (waiting != null) return waiting > 0 ? [{ ...line, outstanding: waiting }] : [];
      if (anyKnown || order.billingStatus !== "BILLED" || line.outstanding <= 0) return [];
      return [line];
    });
    if (lines.length) offered.push({ ...order, lines });
  }
  return offered;
}
