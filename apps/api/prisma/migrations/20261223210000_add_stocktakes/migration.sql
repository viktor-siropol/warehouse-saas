BEGIN;
-- CreateEnum
CREATE TYPE "StocktakeStatus" AS ENUM ('DRAFT', 'IN_PROGRESS', 'SUBMITTED', 'APPROVED', 'RECONCILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "Stocktake" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "status" "StocktakeStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "reconciledAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "Stocktake_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StocktakeLine" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "stocktakeId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "lotId" UUID,
    "serialId" UUID,
    "expectedQuantity" DECIMAL(18,3) NOT NULL,
    "countedQuantity" DECIMAL(18,3),
    "countedById" UUID,
    "countedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StocktakeLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Stocktake_list_idx" ON "Stocktake"("organizationId", "warehouseId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Stocktake_scope_key" ON "Stocktake"("organizationId", "warehouseId", "id");

-- CreateIndex
CREATE INDEX "StocktakeLine_scope_idx" ON "StocktakeLine"("stocktakeId", "locationId", "productId");

-- CreateIndex
CREATE INDEX "StocktakeLine_lookup_idx" ON "StocktakeLine"("organizationId", "productId", "serialId");

-- CreateIndex
CREATE UNIQUE INDEX "StocktakeLine_serial_key" ON "StocktakeLine"("stocktakeId", "serialId");

-- AddForeignKey
ALTER TABLE "Stocktake" ADD CONSTRAINT "Stocktake_warehouse_fk" FOREIGN KEY ("organizationId", "warehouseId") REFERENCES "Warehouse"("organizationId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Stocktake" ADD CONSTRAINT "Stocktake_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StocktakeLine" ADD CONSTRAINT "StocktakeLine_session_fk" FOREIGN KEY ("organizationId", "warehouseId", "stocktakeId") REFERENCES "Stocktake"("organizationId", "warehouseId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StocktakeLine" ADD CONSTRAINT "StocktakeLine_location_fk" FOREIGN KEY ("warehouseId", "locationId") REFERENCES "WarehouseLocation"("warehouseId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StocktakeLine" ADD CONSTRAINT "StocktakeLine_product_fk" FOREIGN KEY ("organizationId", "productId") REFERENCES "Product"("organizationId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StocktakeLine" ADD CONSTRAINT "StocktakeLine_lot_fk" FOREIGN KEY ("productId", "lotId") REFERENCES "ProductLot"("productId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StocktakeLine" ADD CONSTRAINT "StocktakeLine_serial_fk" FOREIGN KEY ("organizationId", "productId", "serialId") REFERENCES "ProductSerial"("organizationId", "productId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StocktakeLine" ADD CONSTRAINT "StocktakeLine_countedById_fkey" FOREIGN KEY ("countedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "Stocktake" ADD CONSTRAINT "Stocktake_state_check" CHECK (
  "version" >= 0 AND
  (("status" = 'CANCELLED') = ("cancelledAt" IS NOT NULL)) AND
  (("status" = 'RECONCILED') = ("reconciledAt" IS NOT NULL)) AND
  ("status" = 'CANCELLED' OR (
    (("status" <> 'DRAFT') = ("startedAt" IS NOT NULL)) AND
    (("status" IN ('SUBMITTED','APPROVED','RECONCILED')) = ("submittedAt" IS NOT NULL)) AND
    (("status" IN ('APPROVED','RECONCILED')) = ("approvedAt" IS NOT NULL))
  )) AND
  ("submittedAt" IS NULL OR ("startedAt" IS NOT NULL AND "submittedAt" >= "startedAt")) AND
  ("approvedAt" IS NULL OR ("submittedAt" IS NOT NULL AND "approvedAt" >= "submittedAt")) AND
  ("reconciledAt" IS NULL OR "reconciledAt" >= "approvedAt")
);
ALTER TABLE "StocktakeLine" ADD CONSTRAINT "StocktakeLine_values_check" CHECK (
  "version" >= 0 AND "expectedQuantity" >= 0 AND "expectedQuantity" <> 'NaN'::numeric AND
  ("countedQuantity" IS NULL OR ("countedQuantity" >= 0 AND "countedQuantity" <> 'NaN'::numeric)) AND
  num_nonnulls("countedQuantity","countedAt","countedById") IN (0,3) AND
  ("serialId" IS NULL OR ("expectedQuantity" IN (0,1) AND ("countedQuantity" IS NULL OR "countedQuantity" IN (0,1))))
);
CREATE UNIQUE INDEX "StocktakeLine_bulk_key" ON "StocktakeLine" ("stocktakeId","locationId","productId")
WHERE "lotId" IS NULL AND "serialId" IS NULL;
CREATE UNIQUE INDEX "StocktakeLine_lot_key" ON "StocktakeLine" ("stocktakeId","locationId","productId","lotId")
WHERE "lotId" IS NOT NULL AND "serialId" IS NULL;

COMMIT;
