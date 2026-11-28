-- Existing orders select their flow on the next action. New orders use bill-and-hold.
ALTER TABLE "SalesOrder" ADD COLUMN "billAndHold" BOOLEAN;
ALTER TABLE "SalesOrder" ALTER COLUMN "billAndHold" SET DEFAULT true;
ALTER TABLE "SalesOrderLine" ADD COLUMN "preInvoiceShippedQty" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "CustomerInvoiceStock" (
    "id" SERIAL NOT NULL PRIMARY KEY,
    "invoiceLineId" INTEGER NOT NULL REFERENCES "CustomerInvoiceLine"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "lotId" INTEGER NOT NULL REFERENCES "InventoryLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "qtyRemaining" INTEGER NOT NULL CHECK ("qtyRemaining" >= 0)
);
CREATE INDEX "CustomerInvoiceStock_invoiceLineId_id_idx" ON "CustomerInvoiceStock"("invoiceLineId", "id");

ALTER TABLE "SystemStockBalance" ADD CONSTRAINT "SystemStockBalance_quantity_check"
    CHECK ("qty" >= 0 AND "uncostedQty" BETWEEN 0 AND "qty");

UPDATE "TransactionDocument" SET "name" = 'Legacy Sales Shipment' WHERE "eventType" = 'SALES_SHIPPED';
UPDATE "TransactionMapLine"
    SET "role" = 'inventoryOnHand'
    WHERE "role" = 'inventoryOutbound'
      AND "documentId" IN (SELECT "id" FROM "TransactionDocument" WHERE "eventType" = 'INVOICE_POSTED');
