-- Keep the source lot both before invoicing and after a physical issue.
ALTER TABLE "CustomerInvoiceStock"
    ALTER COLUMN "invoiceLineId" DROP NOT NULL,
    ADD COLUMN "salesOrderLineId" INTEGER REFERENCES "SalesOrderLine"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD COLUMN "qtyShipped" INTEGER NOT NULL DEFAULT 0,
    ADD CONSTRAINT "CustomerInvoiceStock_owner_check" CHECK (
        ("invoiceLineId" IS NULL AND "salesOrderLineId" IS NOT NULL AND "qtyShipped" = 0)
        OR ("invoiceLineId" IS NOT NULL AND "salesOrderLineId" IS NULL AND "qtyShipped" >= 0)
    );
CREATE INDEX "CustomerInvoiceStock_salesOrderLineId_id_idx" ON "CustomerInvoiceStock"("salesOrderLineId", "id");
CREATE INDEX "CustomerInvoiceStock_lotId_salesOrderLineId_idx" ON "CustomerInvoiceStock"("lotId", "salesOrderLineId");
