ALTER TABLE "InventoryLot" ADD COLUMN "transferInQty" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "InventoryLot" DROP CONSTRAINT "lot_remaining_within_in",
  ADD CONSTRAINT "lot_remaining_within_in" CHECK (
    "transferInQty" >= 0 AND "qtyRemaining" BETWEEN 0 AND "qtyIn" + "transferInQty"
  );

-- CreateTable
CREATE TABLE "InventoryTransfer" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "fromWarehouseId" INTEGER NOT NULL,
    "toWarehouseId" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "date" DATE NOT NULL,
    "notes" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "shippedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),

    CONSTRAINT "InventoryTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryTransferLine" (
    "id" SERIAL NOT NULL,
    "transferId" INTEGER NOT NULL,
    "itemId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "InventoryTransferLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryTransferLot" (
    "lineId" INTEGER NOT NULL,
    "lotId" INTEGER NOT NULL,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "InventoryTransferLot_pkey" PRIMARY KEY ("lineId","lotId")
);

-- CreateIndex
CREATE UNIQUE INDEX "InventoryTransfer_number_key" ON "InventoryTransfer"("number");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryTransferLine_transferId_itemId_key" ON "InventoryTransferLine"("transferId", "itemId");

-- CreateIndex
CREATE INDEX "InventoryTransferLot_lotId_idx" ON "InventoryTransferLot"("lotId");

-- AddForeignKey
ALTER TABLE "InventoryTransfer" ADD CONSTRAINT "InventoryTransfer_fromWarehouseId_fkey" FOREIGN KEY ("fromWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryTransfer" ADD CONSTRAINT "InventoryTransfer_toWarehouseId_fkey" FOREIGN KEY ("toWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryTransferLine" ADD CONSTRAINT "InventoryTransferLine_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "InventoryTransfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryTransferLine" ADD CONSTRAINT "InventoryTransferLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryTransferLot" ADD CONSTRAINT "InventoryTransferLot_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "InventoryTransferLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryTransferLot" ADD CONSTRAINT "InventoryTransferLot_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "InventoryLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
