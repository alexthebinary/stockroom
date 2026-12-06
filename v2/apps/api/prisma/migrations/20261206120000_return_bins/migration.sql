ALTER TABLE "SalesReturnLine"
    ADD COLUMN "qtyReceived" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "custodyLotId" INTEGER;

ALTER TABLE "VendorCreditLine"
    ADD COLUMN "qtyIssued" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "SalesReturnLine_custodyLotId_key" ON "SalesReturnLine"("custodyLotId");
ALTER TABLE "SalesReturnLine" ADD CONSTRAINT "SalesReturnLine_custodyLotId_fkey"
    FOREIGN KEY ("custodyLotId") REFERENCES "InventoryLot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Posting these documents used to complete the physical movement as well.
UPDATE "SalesReturnLine" AS line
SET "qtyReceived" = line."qty" - line."qtyFromCustody"
FROM "SalesReturn" AS doc
WHERE doc."id" = line."salesReturnId" AND doc."status" = 'POSTED';

UPDATE "VendorCreditLine" AS line
SET "qtyIssued" = line."qty"
FROM "VendorCredit" AS doc
WHERE doc."id" = line."creditId" AND doc."kind" = 'RETURN' AND line."received";
