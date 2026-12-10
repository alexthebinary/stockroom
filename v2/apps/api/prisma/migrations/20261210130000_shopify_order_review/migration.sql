BEGIN;

-- Fail if a warehouse has several mappings. The shop must choose which location it supplies.
CREATE UNIQUE INDEX "ChannelLocationMap_connectionId_warehouseId_key"
    ON "ChannelLocationMap"("connectionId", "warehouseId");

CREATE TABLE "ChannelOrderCancellation" (
    "connectionId" TEXT NOT NULL,
    "externalOrderId" TEXT NOT NULL,
    "salesOrderId" INTEGER,
    CONSTRAINT "ChannelOrderCancellation_pkey" PRIMARY KEY ("connectionId", "externalOrderId"),
    CONSTRAINT "ChannelOrderCancellation_connectionId_fkey" FOREIGN KEY ("connectionId")
        REFERENCES "ChannelConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ChannelOrderCancellation_salesOrderId_fkey" FOREIGN KEY ("salesOrderId")
        REFERENCES "SalesOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ChannelOrderCancellation_salesOrderId_idx" ON "ChannelOrderCancellation"("salesOrderId");

-- Remember cancellations already received, including parked events without an order link.
WITH cancellations AS (
    SELECT DISTINCT e."connectionId", COALESCE(
        substring(e.payload->>'admin_graphql_api_id' FROM '^gid://shopify/Order/[1-9][0-9]*$'),
        'gid://shopify/Order/' || substring(e.payload->>'id' FROM '^[1-9][0-9]*$')
    ) AS "externalOrderId"
    FROM "ChannelEvent" e
    JOIN "ChannelConnection" c ON c.id = e."connectionId"
    WHERE c.kind = 'SHOPIFY' AND e.direction = 'IN' AND e.topic = 'orders/cancelled'
)
INSERT INTO "ChannelOrderCancellation" ("connectionId", "externalOrderId", "salesOrderId")
SELECT cancelled."connectionId", cancelled."externalOrderId", sales.id
FROM cancellations cancelled
LEFT JOIN "ChannelLink" link ON link."connectionId" = cancelled."connectionId"
    AND link.kind = 'ORDER' AND link."externalId" = cancelled."externalOrderId"
LEFT JOIN "SalesOrder" sales ON sales.id = link."localId"
WHERE cancelled."externalOrderId" IS NOT NULL;

COMMIT;
