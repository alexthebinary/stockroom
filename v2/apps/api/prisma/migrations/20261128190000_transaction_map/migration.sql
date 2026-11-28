-- Editable Transaction Map: a document's class and Dr/Cr accounts drive new postings.
CREATE TABLE "TransactionDocument" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "class" TEXT NOT NULL DEFAULT 'POSTING',
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "eventType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TransactionDocument_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TransactionDocument_name_key" UNIQUE ("name"),
    CONSTRAINT "TransactionDocument_eventType_key" UNIQUE ("eventType")
);

CREATE TABLE "TransactionMapLine" (
    "id" SERIAL NOT NULL,
    "documentId" INTEGER NOT NULL,
    "side" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "accountId" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "TransactionMapLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TransactionMapLine_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "TransactionDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TransactionMapLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "TransactionMapLine_documentId_sortOrder_idx" ON "TransactionMapLine"("documentId", "sortOrder");

-- Custodial / Vendor-Held locations, separate from legacy StockBalance rows.
CREATE TABLE "SystemStockBalance" (
    "id" SERIAL NOT NULL,
    "itemId" INTEGER NOT NULL,
    "warehouseId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "qty" INTEGER NOT NULL DEFAULT 0,
    "uncostedQty" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SystemStockBalance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SystemStockBalance_itemId_warehouseId_kind_key" UNIQUE ("itemId","warehouseId","kind")
);
