-- Legacy bill lines and lots keep their existing accounting treatment.
ALTER TABLE "VendorBillLine" ADD COLUMN "vendorHeld" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InventoryLot" ADD COLUMN "receiptNonPosting" BOOLEAN NOT NULL DEFAULT false;
UPDATE "TransactionDocument" SET "name" = 'Legacy Receipt Reversal' WHERE "eventType" = 'RECEIPT_LANDED';
