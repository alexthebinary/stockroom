CREATE TABLE "CustomerRefund" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "actionId" UUID,
    "status" TEXT NOT NULL DEFAULT 'POSTED',
    "version" INTEGER NOT NULL DEFAULT 0,
    "customerId" INTEGER NOT NULL,
    "requestedInvoiceId" INTEGER,
    "amountCents" INTEGER NOT NULL CHECK ("amountCents" > 0),
    "method" TEXT NOT NULL DEFAULT 'BANK',
    "refundedAt" TIMESTAMP(3) NOT NULL,
    "memo" TEXT,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,

    CONSTRAINT "CustomerRefund_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerRefund_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CustomerRefund_number_key" ON "CustomerRefund"("number");
CREATE UNIQUE INDEX "CustomerRefund_actionId_key" ON "CustomerRefund"("actionId");
CREATE INDEX "CustomerRefund_customerId_idx" ON "CustomerRefund"("customerId");

CREATE TABLE "CustomerRefundAllocation" (
    "refundId" INTEGER NOT NULL,
    "invoiceId" INTEGER NOT NULL,
    "amountCents" INTEGER NOT NULL CHECK ("amountCents" > 0),

    CONSTRAINT "CustomerRefundAllocation_pkey" PRIMARY KEY ("refundId", "invoiceId"),
    CONSTRAINT "CustomerRefundAllocation_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "CustomerRefund"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CustomerRefundAllocation_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "CustomerRefundAllocation_invoiceId_idx" ON "CustomerRefundAllocation"("invoiceId");
