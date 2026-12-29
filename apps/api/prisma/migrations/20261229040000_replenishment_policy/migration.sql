BEGIN;
CREATE TABLE "ReplenishmentPolicy" (
  "organizationId" UUID NOT NULL,
  "warehouseId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "safetyStock" DECIMAL(18,3) NOT NULL DEFAULT 0,
  "dailyDemand" DECIMAL(18,3) NOT NULL DEFAULT 0,
  "leadTimeDays" INTEGER NOT NULL DEFAULT 0,
  "targetStock" DECIMAL(18,3) NOT NULL,
  "packageCode" VARCHAR(16),
  "version" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ReplenishmentPolicy_pkey" PRIMARY KEY ("warehouseId","productId"),
  CONSTRAINT "Replenishment_limits" CHECK (
    "safetyStock" >= 0 AND "safetyStock" <> 'NaN'::numeric AND
    "dailyDemand" >= 0 AND "dailyDemand" <> 'NaN'::numeric AND
    "leadTimeDays" >= 0 AND "version" >= 0 AND
    "targetStock" <> 'NaN'::numeric AND
    "targetStock" > "safetyStock" + "dailyDemand" * "leadTimeDays"
  ),
  CONSTRAINT "Replenishment_warehouse_fk" FOREIGN KEY ("organizationId","warehouseId")
    REFERENCES "Warehouse"("organizationId","id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "Replenishment_product_fk" FOREIGN KEY ("organizationId","productId")
    REFERENCES "Product"("organizationId","id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "Replenishment_inventory_fk" FOREIGN KEY ("warehouseId","productId")
    REFERENCES "Inventory"("warehouseId","productId") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "Replenishment_package_fk" FOREIGN KEY ("organizationId","productId","packageCode")
    REFERENCES "ProductPackaging"("organizationId","productId","code") ON DELETE NO ACTION ON UPDATE NO ACTION
);
CREATE INDEX "Replenishment_warehouse_idx" ON "ReplenishmentPolicy" ("organizationId","warehouseId");
CREATE INDEX "Replenishment_package_idx" ON "ReplenishmentPolicy" ("organizationId","productId","packageCode");
COMMIT;
