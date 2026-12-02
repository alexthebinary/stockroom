BEGIN;

-- Prisma runs this migration separately in each company's schema.
INSERT INTO "Account" ("code", "name", "type", "normalSide", "purpose")
VALUES ('4060', 'Sales Returns & Allowances – Shipping/Handling', 'INCOME', 'DEBIT',
        'Shipping & handling credits posted on sales returns (contra-income)')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "Account" ("code", "name", "type", "normalSide", "purpose")
SELECT '4050', 'Sales Returns and Allowances', 'INCOME', 'DEBIT',
       'Product credits posted on sales returns (contra-income)'
WHERE EXISTS (SELECT 1 FROM "Account" WHERE "code" = '4500')
ON CONFLICT ("code") DO NOTHING;

UPDATE "JournalLine" AS line SET "accountId" = replacement."id"
FROM "Account" AS duplicate, "Account" AS replacement
WHERE duplicate."code" = '4500' AND replacement."code" = '4050' AND line."accountId" = duplicate."id";

UPDATE "TransactionMapLine" AS line SET "accountId" = replacement."id"
FROM "Account" AS duplicate, "Account" AS replacement
WHERE duplicate."code" = '4500' AND replacement."code" = '4050' AND line."accountId" = duplicate."id";

UPDATE "PostingRule" AS rule SET "accountId" = replacement."id"
FROM "Account" AS duplicate, "Account" AS replacement
WHERE duplicate."code" = '4500' AND replacement."code" = '4050' AND rule."accountId" = duplicate."id";

-- Preserve parent links and posting-rule change history.
DELETE FROM "Account" AS duplicate
WHERE duplicate."code" = '4500'
  AND NOT EXISTS (SELECT 1 FROM "JournalLine" WHERE "accountId" = duplicate."id")
  AND NOT EXISTS (SELECT 1 FROM "TransactionMapLine" WHERE "accountId" = duplicate."id")
  AND NOT EXISTS (SELECT 1 FROM "PostingRule" WHERE "accountId" = duplicate."id")
  AND NOT EXISTS (SELECT 1 FROM "Account" WHERE "parentId" = duplicate."id")
  AND NOT EXISTS (SELECT 1 FROM "PostingRuleChange" WHERE duplicate."id" IN ("fromAccountId", "toAccountId"));

INSERT INTO "PostingRule" ("role", "accountId")
SELECT 'salesReturnsShipping', "id" FROM "Account" WHERE "code" = '4060'
ON CONFLICT ("role") DO NOTHING;

-- Existing built-in documents keep their explicit overrides and row order.
UPDATE "TransactionMapLine" AS line
SET "role" = 'salesReturnsShipping', "label" = 'Sales returns & allowances – shipping/handling'
FROM "TransactionDocument" AS doc
WHERE line."documentId" = doc."id" AND doc."eventType" = 'SALES_RETURN' AND line."role" = 'shippingRevenue';

INSERT INTO "TransactionMapLine" ("documentId", "side", "role", "label", "sortOrder")
SELECT doc."id", 'DEBIT', 'salesReturnsShipping', 'Sales returns & allowances – shipping/handling',
       COALESCE((SELECT MAX(line."sortOrder") + 1 FROM "TransactionMapLine" AS line WHERE line."documentId" = doc."id"), 0)
FROM "TransactionDocument" AS doc
WHERE doc."eventType" = 'SALES_RETURN'
  AND NOT EXISTS (SELECT 1 FROM "TransactionMapLine" AS line
                  WHERE line."documentId" = doc."id" AND line."role" = 'salesReturnsShipping');

COMMIT;
