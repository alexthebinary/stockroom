ALTER TABLE "Customer"
    ADD COLUMN "billingAddress" JSONB,
    ADD COLUMN "shippingAddress" JSONB,
    ADD COLUMN "shippingSameAsBilling" BOOLEAN;

ALTER TABLE "SalesOrder"
    ADD COLUMN "billingAddress" JSONB,
    ADD COLUMN "shippingAddress" JSONB;

ALTER TABLE "CustomerInvoice"
    ADD COLUMN "billingAddress" JSONB,
    ADD COLUMN "shippingAddress" JSONB;

UPDATE "SalesOrder" AS doc
SET "billingAddress" = c."billingAddress",
    "shippingAddress" = CASE WHEN c."shippingSameAsBilling" THEN c."billingAddress" ELSE c."shippingAddress" END
FROM "Customer" AS c
WHERE c.id = doc."customerId";

UPDATE "CustomerInvoice" AS doc
SET "billingAddress" = c."billingAddress",
    "shippingAddress" = CASE WHEN c."shippingSameAsBilling" THEN c."billingAddress" ELSE c."shippingAddress" END
FROM "Customer" AS c
WHERE c.id = doc."customerId";
