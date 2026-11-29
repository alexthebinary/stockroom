-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "qtyReturnedFromCustody" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SalesReturn" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "invoiceId" INTEGER NOT NULL,
    "warehouseId" INTEGER NOT NULL,
    "returnDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "refundCharges" BOOLEAN NOT NULL DEFAULT false,
    "subtotalCents" INTEGER NOT NULL,
    "shippingCents" INTEGER NOT NULL DEFAULT 0,
    "taxCents" INTEGER NOT NULL DEFAULT 0,
    "totalCents" INTEGER NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "postedAt" TIMESTAMP(3),
    "postedBy" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,

    CONSTRAINT "SalesReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesReturnLine" (
    "id" SERIAL NOT NULL,
    "salesReturnId" INTEGER NOT NULL,
    "invoiceLineId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,
    "qtyFromCustody" INTEGER NOT NULL,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "amountCents" INTEGER NOT NULL,
    "costCents" INTEGER NOT NULL,
    "receivedLotId" INTEGER,

    CONSTRAINT "SalesReturnLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesReturnCustody" (
    "salesReturnLineId" INTEGER NOT NULL,
    "invoiceStockId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "SalesReturnCustody_pkey" PRIMARY KEY ("salesReturnLineId","invoiceStockId")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalesReturn_number_key" ON "SalesReturn"("number");

-- CreateIndex
CREATE INDEX "SalesReturn_invoiceId_status_idx" ON "SalesReturn"("invoiceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SalesReturnLine_receivedLotId_key" ON "SalesReturnLine"("receivedLotId");

-- CreateIndex
CREATE INDEX "SalesReturnLine_invoiceLineId_idx" ON "SalesReturnLine"("invoiceLineId");

-- CreateIndex
CREATE UNIQUE INDEX "SalesReturnLine_salesReturnId_invoiceLineId_key" ON "SalesReturnLine"("salesReturnId", "invoiceLineId");

-- CreateIndex
CREATE INDEX "SalesReturnCustody_invoiceStockId_idx" ON "SalesReturnCustody"("invoiceStockId");

-- AddForeignKey
ALTER TABLE "SalesReturn" ADD CONSTRAINT "SalesReturn_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturn" ADD CONSTRAINT "SalesReturn_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnLine" ADD CONSTRAINT "SalesReturnLine_salesReturnId_fkey" FOREIGN KEY ("salesReturnId") REFERENCES "SalesReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnLine" ADD CONSTRAINT "SalesReturnLine_invoiceLineId_fkey" FOREIGN KEY ("invoiceLineId") REFERENCES "CustomerInvoiceLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnLine" ADD CONSTRAINT "SalesReturnLine_receivedLotId_fkey" FOREIGN KEY ("receivedLotId") REFERENCES "InventoryLot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnCustody" ADD CONSTRAINT "SalesReturnCustody_salesReturnLineId_fkey" FOREIGN KEY ("salesReturnLineId") REFERENCES "SalesReturnLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnCustody" ADD CONSTRAINT "SalesReturnCustody_invoiceStockId_fkey" FOREIGN KEY ("invoiceStockId") REFERENCES "CustomerInvoiceStock"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
