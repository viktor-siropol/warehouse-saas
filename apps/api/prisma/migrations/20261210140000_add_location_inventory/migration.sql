BEGIN;

-- Keep aggregate writes out during backfill.
LOCK TABLE "Inventory" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "WarehouseLocation" IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "WarehouseLocation" WHERE "code" = '__SYSTEM_UNALLOCATED__') THEN
    RAISE EXCEPTION 'Reserved system location code already exists';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Inventory" i
    JOIN "Warehouse" w ON w.id = i."warehouseId"
    JOIN "Product" p ON p.id = i."productId"
    WHERE w."organizationId" <> p."organizationId"
       OR i.quantity < 0 OR i."reservedQuantity" < 0
       OR i."reservedQuantity" > i.quantity
  ) THEN
    RAISE EXCEPTION 'Invalid existing inventory or tenant mismatch';
  END IF;
END $$;

CREATE TABLE "LocationInventory" (
  "warehouseId" UUID NOT NULL,
  "locationId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
  "reservedQuantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LocationInventory_pkey" PRIMARY KEY ("warehouseId", "locationId", "productId"),
  CONSTRAINT "LocationInventory_balance_check" CHECK ("quantity" >= 0 AND "reservedQuantity" >= 0 AND "reservedQuantity" <= "quantity")
);
CREATE INDEX "LocationInventory_warehouseId_productId_idx" ON "LocationInventory"("warehouseId", "productId");
ALTER TABLE "LocationInventory" ADD CONSTRAINT "LocationInventory_warehouseId_locationId_fkey" FOREIGN KEY ("warehouseId", "locationId") REFERENCES "WarehouseLocation"("warehouseId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LocationInventory" ADD CONSTRAINT "LocationInventory_warehouseId_productId_fkey" FOREIGN KEY ("warehouseId", "productId") REFERENCES "Inventory"("warehouseId", "productId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing stock has no known physical bin. Do not invent its position.
INSERT INTO "WarehouseLocation" ("id", "warehouseId", "code", "name", "kind", "isActive", "updatedAt")
SELECT gen_random_uuid(), x."warehouseId", '__SYSTEM_UNALLOCATED__', 'Unallocated stock', 'STORAGE', true, CURRENT_TIMESTAMP
FROM (SELECT DISTINCT "warehouseId" FROM "Inventory") x;

INSERT INTO "LocationInventory" ("warehouseId", "locationId", "productId", "quantity", "reservedQuantity", "updatedAt")
SELECT i."warehouseId", l.id, i."productId", i.quantity, i."reservedQuantity", CURRENT_TIMESTAMP
FROM "Inventory" i JOIN "WarehouseLocation" l
  ON l."warehouseId" = i."warehouseId" AND l.code = '__SYSTEM_UNALLOCATED__';

-- Transitional bridge: while only the unallocated location carries stock,
-- legacy writers (including old API versions) maintain both balances atomically.
-- Replace/extend before enabling physical location allocation.
CREATE FUNCTION warehouse_sync_unallocated_inventory() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target_location UUID;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Warehouse" w JOIN "Product" p
      ON p."organizationId" = w."organizationId"
    WHERE w.id = NEW."warehouseId" AND p.id = NEW."productId"
  ) THEN
    RAISE EXCEPTION 'Inventory tenant mismatch';
  END IF;

  IF NEW.quantity < 0 OR NEW."reservedQuantity" < 0 OR NEW."reservedQuantity" > NEW.quantity THEN
    RAISE EXCEPTION 'Invalid inventory balance';
  END IF;

  INSERT INTO "WarehouseLocation" ("id", "warehouseId", "code", "name", "kind", "isActive", "updatedAt")
  VALUES (gen_random_uuid(), NEW."warehouseId", '__SYSTEM_UNALLOCATED__', 'Unallocated stock', 'STORAGE', true, CURRENT_TIMESTAMP)
  ON CONFLICT ("warehouseId", "code") DO NOTHING;

  SELECT id INTO STRICT target_location FROM "WarehouseLocation"
    WHERE "warehouseId" = NEW."warehouseId" AND code = '__SYSTEM_UNALLOCATED__' AND "isActive";

  IF EXISTS (
    SELECT 1 FROM "LocationInventory" li
    WHERE li."warehouseId" = NEW."warehouseId" AND li."productId" = NEW."productId"
      AND li."locationId" <> target_location AND (li.quantity <> 0 OR li."reservedQuantity" <> 0)
  ) THEN
    RAISE EXCEPTION 'Physical location allocation requires the next stock integration stage';
  END IF;

  INSERT INTO "LocationInventory" ("warehouseId", "locationId", "productId", "quantity", "reservedQuantity", "updatedAt")
  VALUES (NEW."warehouseId", target_location, NEW."productId", NEW.quantity, NEW."reservedQuantity", CURRENT_TIMESTAMP)
  ON CONFLICT ("warehouseId", "locationId", "productId") DO UPDATE SET
    "quantity" = EXCLUDED."quantity", "reservedQuantity" = EXCLUDED."reservedQuantity", "updatedAt" = CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;

CREATE TRIGGER warehouse_sync_unallocated_inventory_trigger
AFTER INSERT OR UPDATE OF "quantity", "reservedQuantity" ON "Inventory"
FOR EACH ROW EXECUTE FUNCTION warehouse_sync_unallocated_inventory();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Inventory" i LEFT JOIN "LocationInventory" li
      ON li."warehouseId" = i."warehouseId" AND li."productId" = i."productId"
    GROUP BY i."warehouseId", i."productId", i.quantity, i."reservedQuantity"
    HAVING COUNT(li."locationId") <> 1 OR SUM(li.quantity) IS DISTINCT FROM i.quantity
      OR SUM(li."reservedQuantity") IS DISTINCT FROM i."reservedQuantity"
  ) THEN
    RAISE EXCEPTION 'Location inventory backfill reconciliation failed';
  END IF;
END $$;
COMMIT;
