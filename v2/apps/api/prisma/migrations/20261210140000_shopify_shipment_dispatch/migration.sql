BEGIN;

CREATE TABLE "ChannelShipmentDispatch" (
    "connectionId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "fulfillmentId" TEXT,
    CONSTRAINT "ChannelShipmentDispatch_pkey" PRIMARY KEY ("connectionId", "shipmentId"),
    CONSTRAINT "ChannelShipmentDispatch_connectionId_fkey" FOREIGN KEY ("connectionId")
        REFERENCES "ChannelConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- An old failed send may have reached Shopify. Its fulfillment link was keyed by order, not shipment.
INSERT INTO "ChannelShipmentDispatch" ("connectionId", "shipmentId")
SELECT "connectionId", "externalId"
FROM "ChannelEvent"
WHERE direction = 'OUT' AND topic = 'order.fulfill' AND status IN ('FAILED', 'RECEIVED') AND attempts > 0;

COMMIT;
