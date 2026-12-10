CREATE TYPE "ChannelKind" AS ENUM ('SHOPIFY', 'SALEOR');

-- CreateEnum
CREATE TYPE "ChannelEventStatus" AS ENUM ('RECEIVED', 'DONE', 'PARKED', 'FAILED');
CREATE TYPE "ChannelLinkKind" AS ENUM ('ORDER', 'ITEM', 'CUSTOMER', 'FULFILLMENT');
CREATE TABLE "ChannelConnection" (
    "id" TEXT NOT NULL,
    "kind" "ChannelKind" NOT NULL,
    "shopDomain" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "secretRef" TEXT NOT NULL,
    "apiVersion" TEXT NOT NULL DEFAULT '2026-10',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "defaultWarehouseId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChannelConnection_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ChannelLocationMap" (
    "connectionId" TEXT NOT NULL,
    "externalLocationId" TEXT NOT NULL,
    "warehouseId" INTEGER NOT NULL,
    CONSTRAINT "ChannelLocationMap_pkey" PRIMARY KEY ("connectionId","externalLocationId")
);
CREATE TABLE "ChannelEvent" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'IN',
    "topic" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "ChannelEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "runAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ChannelEvent_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ChannelLink" (
    "connectionId" TEXT NOT NULL,
    "kind" "ChannelLinkKind" NOT NULL,
    "externalId" TEXT NOT NULL,
    "localId" INTEGER NOT NULL,
    CONSTRAINT "ChannelLink_pkey" PRIMARY KEY ("connectionId","kind","externalId")
);
CREATE UNIQUE INDEX "ChannelConnection_kind_shopDomain_key" ON "ChannelConnection"("kind", "shopDomain");
CREATE INDEX "ChannelLocationMap_warehouseId_idx" ON "ChannelLocationMap"("warehouseId");
CREATE INDEX "ChannelEvent_status_runAfter_idx" ON "ChannelEvent"("status", "runAfter");
CREATE UNIQUE INDEX "ChannelEvent_connectionId_direction_externalId_key" ON "ChannelEvent"("connectionId", "direction", "externalId");
CREATE INDEX "ChannelLink_kind_localId_idx" ON "ChannelLink"("kind", "localId");
ALTER TABLE "ChannelLocationMap" ADD CONSTRAINT "ChannelLocationMap_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ChannelConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChannelEvent" ADD CONSTRAINT "ChannelEvent_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ChannelConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChannelLink" ADD CONSTRAINT "ChannelLink_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ChannelConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
