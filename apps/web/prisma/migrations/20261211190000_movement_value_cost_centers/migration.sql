-- AlterTable
ALTER TABLE "ProductCategory" ADD COLUMN     "costCenterId" TEXT;

-- AlterTable
ALTER TABLE "InventoryMovement" ADD COLUMN     "costCenterId" TEXT,
ADD COLUMN     "unitCost" DECIMAL(14,4),
ADD COLUMN     "value" DECIMAL(14,4);

-- AlterTable
ALTER TABLE "CashRegister" ADD COLUMN     "costCenterId" TEXT;

-- CreateTable
CREATE TABLE "CostCenter" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostCenter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockSnapshot" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'COUNT_CLOSE',
    "countId" TEXT,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "totalValue" DECIMAL(14,2) NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockSnapshotLine" (
    "id" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unitCost" DECIMAL(14,4) NOT NULL,
    "value" DECIMAL(14,4) NOT NULL,

    CONSTRAINT "StockSnapshotLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CostCenter_hotelId_idx" ON "CostCenter"("hotelId");

-- CreateIndex
CREATE UNIQUE INDEX "CostCenter_hotelId_code_key" ON "CostCenter"("hotelId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "StockSnapshot_countId_key" ON "StockSnapshot"("countId");

-- CreateIndex
CREATE INDEX "StockSnapshot_hotelId_takenAt_idx" ON "StockSnapshot"("hotelId", "takenAt");

-- CreateIndex
CREATE INDEX "StockSnapshotLine_productId_idx" ON "StockSnapshotLine"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "StockSnapshotLine_snapshotId_productId_key" ON "StockSnapshotLine"("snapshotId", "productId");

-- CreateIndex
CREATE INDEX "InventoryMovement_hotelId_costCenterId_createdAt_idx" ON "InventoryMovement"("hotelId", "costCenterId", "createdAt");

-- AddForeignKey
ALTER TABLE "ProductCategory" ADD CONSTRAINT "ProductCategory_costCenterId_fkey" FOREIGN KEY ("costCenterId") REFERENCES "CostCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_costCenterId_fkey" FOREIGN KEY ("costCenterId") REFERENCES "CostCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashRegister" ADD CONSTRAINT "CashRegister_costCenterId_fkey" FOREIGN KEY ("costCenterId") REFERENCES "CostCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostCenter" ADD CONSTRAINT "CostCenter_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockSnapshot" ADD CONSTRAINT "StockSnapshot_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockSnapshot" ADD CONSTRAINT "StockSnapshot_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockSnapshot" ADD CONSTRAINT "StockSnapshot_countId_fkey" FOREIGN KEY ("countId") REFERENCES "InventoryCount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockSnapshotLine" ADD CONSTRAINT "StockSnapshotLine_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "StockSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockSnapshotLine" ADD CONSTRAINT "StockSnapshotLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Default cost centers for every existing hotel (new hotels get them when created).
INSERT INTO "CostCenter" ("id", "hotelId", "code", "name", "sortOrder", "isActive", "createdAt", "updatedAt")
SELECT 'cc' || substr(md5(h."id" || d.code), 1, 23), h."id", d.code, d.name, d.sort, true, NOW(), NOW()
FROM "Hotel" h
CROSS JOIN (VALUES ('BAR', 'Bar', 0), ('KITCHEN', 'Küche', 1), ('BREAKFAST', 'Frühstück', 2), ('MINIBAR', 'Minibar', 3)) AS d(code, name, sort)
ON CONFLICT ("hotelId", "code") DO NOTHING;
