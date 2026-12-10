export type Warehouse = { id: number; code: string; name: string; isSample: boolean };
export type Vendor = { id: number; name: string; kind: "SUPPLIER" | "CARRIER"; email: string | null; phone: string | null; paymentTermsDays: number; isSample: boolean };
export type Barcode = { id: number; code: string; raw: string; packQty: number };
export type Item = {
  id: number;
  sku: string;
  name: string;
  serialNumber?: string | null;
  modelNumber?: string | null;
  weightKg?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  brand?: string | null;
  category?: string | null;
  trackingMode: "NONE" | "SERIAL";
  condition: string;
  conditionOfId: number | null;
  defaultVendorId: number | null;
  reorderPoint?: number | null;
  reorderQty?: number | null;
  lastCostCents: number;
  barcodes?: Barcode[];
  isBundle?: boolean;
  priceCents?: number | null;
  /** First 12 hex chars of the editable fields. Present on GET /api/items/:id; the list omits it. */
  rowHash?: string;
  /** Bundles only: the recipe, and how many can be made now (all warehouses, and per warehouse id). */
  components?: { id: number; sku: string; name: string; qty: number }[];
  available?: number;
  availableByWarehouse?: Record<string, number>;
};

export type BatchRow = {
  row: number;
  status: "create" | "update" | "unchanged" | "conflict" | "error";
  id?: number;
  sku: string;
  name: string;
  changes?: { field: string; from: string | null; to: string | null }[];
  flags?: string[];
  errors?: string[];
};

export type BatchResult = {
  commit: boolean;
  batchId: string;
  company: string;
  summary: { create: number; update: number; unchanged: number; conflict: number; error: number };
  notes: string[];
  rows: BatchRow[];
  error?: string;
};

export type PoLine = {
  id: number;
  itemId: number;
  qtyOrdered: number;
  unitCostCents: number;
  qtyReceived: number;
  qtyHeld: number;
  qtyLanded: number;
  qtyBilled: number;
  qtyReturned: number;
  inboundCents: number;
  addedAtDock: boolean;
  item?: Item;
};

export type PurchaseOrder = {
  id: number;
  number: string;
  vendorId: number | null;
  vendor?: Vendor | null;
  warehouseId: number;
  source: "MANUAL" | "SCAN";
  lifecycle: string;
  billingStatus: "NOT_BILLED" | "DRAFT" | "BILLED";
  paymentStatus: "UNPAID" | "PARTIAL" | "PAID" | "REFUND_DUE";
  receivingStatus: "NOT_RECEIVED" | "PARTIAL" | "RECEIVED";
  notes: string | null;
  version: number;
  createdAt: string;
  createdBy: string;
  lines: PoLine[];
  heldUnits?: number;
  totalEstimateCents?: number;
};

export type BillLine = {
  id: number;
  poLineId: number | null;
  itemId: number | null;
  description: string | null;
  qty: number;
  unitCostCents: number;
  discountCents: number;
  amountCents: number;
  freightCents: number;
  landedCents: number;
  item?: Item;
  poLine?: PoLine | null;
};

export type Bill = {
  id: number;
  number: string;
  kind: "INVENTORY" | "FREIGHT_IN" | "FREIGHT_OUT";
  status: "DRAFT" | "POSTED" | "VOID";
  source: "SCAN" | "MANUAL";
  vendorId: number | null;
  vendor?: Vendor | null;
  poId: number | null;
  po?: PurchaseOrder | null;
  vendorInvoiceNumber: string | null;
  billDate: string;
  termsDays: number;
  dueDate: string;
  freightCents: number;
  allocationBasis: "VALUE" | "QTY";
  subtotalCents: number;
  totalCents: number;
  paidCents: number;
  creditedCents: number;
  openCents?: number;
  heldUnits?: number;
  notes: string | null;
  attachment: string | boolean | null;
  targetPoIds: number[];
  version: number;
  createdAt: string;
  postedAt: string | null;
  postedBy: string | null;
  lines: BillLine[];
};

export type ScanEvent = {
  id: number;
  clientId: string;
  code: string | null;
  itemId: number | null;
  qty: number;
  serial: string | null;
  unknownName: string | null;
  needsReview: boolean;
};

export type Setup = {
  company: { name: string; address: string | null; homeState: string | null; fiscalYearStartMonth: number; setupStep: number; setupCompletedAt: string | null; sampleDataLoadedAt: string | null; feedbackEnabled: boolean };
  required: boolean;
  counts: { profiles: number; warehouses: number; vendors: number; items: number; stocked: number };
  sample: {
    loaded: boolean;
    canClear: boolean;
    widget: { sku: string; name: string; barcode: string; vendorSku: string; costCents: number };
    robot: { sku: string; name: string; barcode: string; vendorSku: string; costCents: number };
    openBox: { sku: string; name: string; barcode: string };
    serials: string[];
    supplier: { name: string };
    carrier: { name: string };
  };
};

export type Home = {
  clerk: { openDeliveries: number; expectedOrders: number };
  accounting: { draftBills: number; heldUnits: number; unknownItems: number; payableCents: number; dueThisWeekCents: number; overdueCents: number };
  admin: { booksSound: boolean; problems: string[] };
};

export type JournalLine = { id: number; side: "DEBIT" | "CREDIT"; amountCents: number; role: string; account: { code: string; name: string } };
export type JournalEntry = { id: number; number: string; sourceType: string; sourceId: number; billId?: number | null; sourceUrl?: string | null; event: string; date: string; memo: string | null; actor: string; reverses: { number: string } | null; lines: JournalLine[] };

/** Customer return whose shipped units still need a warehouse receipt. Pending lines only. */
export type PendingCustomerReturnLine = {
  lineId: number;
  itemId: number;
  sku: string;
  name: string;
  pending: number;
  serials: string[];
  trackingMode: string;
};
export type PendingCustomerReturn = {
  returnId: number;
  number: string;
  customer: { id: number; name: string };
  warehouseId: number;
  date: string;
  lines: PendingCustomerReturnLine[];
};
/** Vendor return of received goods still waiting for a warehouse issue. Pending lines only. */
export type PendingVendorReturnLine = {
  lineId: number;
  itemId: number;
  sku: string;
  name: string;
  pending: number;
};
export type PendingVendorReturn = {
  creditId: number;
  number: string;
  vendor: { id: number; name: string };
  warehouseId: number;
  date: string;
  lines: PendingVendorReturnLine[];
};
export type PendingReturns = {
  customerReturns: PendingCustomerReturn[];
  vendorReturns: PendingVendorReturn[];
};
export type ReceiveReturnLine = { lineId: number; qty: number; serials?: string[] };
export type IssueVendorReturnLine = { lineId: number; qty: number };

export type SalesChannel = {
  id: string;
  kind: "SHOPIFY";
  shopDomain: string;
  clientId: string;
  enabled: boolean;
  defaultWarehouseId: number | null;
};
export type SalesChannelLocation = { id: string; name: string; warehouseId: number | null };
export type SalesChannelEvent = {
  id: string;
  topic: string;
  status: "RECEIVED" | "DONE" | "PARKED" | "FAILED";
  error: string | null;
  createdAt: string;
  updatedAt: string;
};
