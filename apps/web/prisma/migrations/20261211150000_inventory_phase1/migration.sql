-- CreateEnum
CREATE TYPE "InventoryCountType" AS ENUM ('FULL', 'PARTIAL', 'CYCLE');

-- CreateEnum
CREATE TYPE "InventoryFrequency" AS ENUM ('WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY');

-- AlterTable
ALTER TABLE "InventoryCount" ADD COLUMN     "categoryIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "periodKey" TEXT,
ADD COLUMN     "scheduleId" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "submittedById" TEXT,
ADD COLUMN     "type" "InventoryCountType" NOT NULL DEFAULT 'FULL';

-- AlterTable
ALTER TABLE "InventoryCountItem" ADD COLUMN     "reasonCode" TEXT,
ADD COLUMN     "reasonNote" TEXT,
ADD COLUMN     "recountRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "round" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "InventoryZone" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryZone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryCountEntry" (
    "id" TEXT NOT NULL,
    "countId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "zoneId" TEXT,
    "userId" TEXT NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 1,
    "quantity" DECIMAL(14,3) NOT NULL,
    "clientId" TEXT,
    "countedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryCountEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryCountApproval" (
    "id" TEXT NOT NULL,
    "countId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "valueDiffAbs" DECIMAL(14,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryCountApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventorySchedule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "InventoryCountType" NOT NULL DEFAULT 'FULL',
    "frequency" "InventoryFrequency" NOT NULL,
    "graceDays" INTEGER NOT NULL DEFAULT 5,
    "categoryCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hotelIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventorySchedule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InventoryZone_hotelId_idx" ON "InventoryZone"("hotelId");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryZone_hotelId_name_key" ON "InventoryZone"("hotelId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryCountEntry_clientId_key" ON "InventoryCountEntry"("clientId");

-- CreateIndex
CREATE INDEX "InventoryCountEntry_countId_idx" ON "InventoryCountEntry"("countId");

-- CreateIndex
CREATE INDEX "InventoryCountEntry_itemId_round_idx" ON "InventoryCountEntry"("itemId", "round");

-- CreateIndex
CREATE INDEX "InventoryCountApproval_countId_idx" ON "InventoryCountApproval"("countId");

-- CreateIndex
CREATE INDEX "InventorySchedule_organizationId_idx" ON "InventorySchedule"("organizationId");

-- CreateIndex
CREATE INDEX "InventoryCount_scheduleId_periodKey_idx" ON "InventoryCount"("scheduleId", "periodKey");

-- AddForeignKey
ALTER TABLE "InventoryCount" ADD CONSTRAINT "InventoryCount_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryCount" ADD CONSTRAINT "InventoryCount_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "InventorySchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryZone" ADD CONSTRAINT "InventoryZone_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryCountEntry" ADD CONSTRAINT "InventoryCountEntry_countId_fkey" FOREIGN KEY ("countId") REFERENCES "InventoryCount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryCountEntry" ADD CONSTRAINT "InventoryCountEntry_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "InventoryCountItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryCountEntry" ADD CONSTRAINT "InventoryCountEntry_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "InventoryZone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryCountEntry" ADD CONSTRAINT "InventoryCountEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryCountApproval" ADD CONSTRAINT "InventoryCountApproval_countId_fkey" FOREIGN KEY ("countId") REFERENCES "InventoryCount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryCountApproval" ADD CONSTRAINT "InventoryCountApproval_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventorySchedule" ADD CONSTRAINT "InventorySchedule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- New permission: approve counts with a large total variance (management / group).
INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES ('perm_inventory_approve_high', 'inventory.approve_high', 'inventory.approve_high', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Group administrators hold every permission.
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."code" IN ('GROUP_ADMIN', 'GROUP_MANAGER') AND p."code" = 'inventory.approve_high'
ON CONFLICT DO NOTHING;

-- Group managers see hotel counts (calendar, approval).
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."code" = 'GROUP_MANAGER' AND p."code" = 'inventory.view'
ON CONFLICT DO NOTHING;
