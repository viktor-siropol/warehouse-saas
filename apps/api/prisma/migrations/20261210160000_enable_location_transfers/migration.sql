BEGIN;
-- All current aggregate writers remain compatible. Physical allocation must
-- be explicit; warehouse-level operations affect only unallocated stock.
LOCK TABLE "Inventory" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "WarehouseLocation" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "LocationInventory" IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Inventory" i
    LEFT JOIN "LocationInventory" li USING ("warehouseId", "productId")
    GROUP BY i."warehouseId", i."productId", i.quantity, i."reservedQuantity"
    HAVING COUNT(li."locationId") = 0
       OR SUM(li.quantity) IS DISTINCT FROM i.quantity
       OR SUM(li."reservedQuantity") IS DISTINCT FROM i."reservedQuantity"
  ) OR EXISTS (
    SELECT 1 FROM "LocationInventory" li
    JOIN "WarehouseLocation" l ON l."warehouseId" = li."warehouseId" AND l.id = li."locationId"
    WHERE l.code <> '__SYSTEM_UNALLOCATED__' AND li."reservedQuantity" <> 0
  ) THEN
    RAISE EXCEPTION 'Invalid balance before location transfers';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION warehouse_sync_unallocated_inventory() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target_location UUID;
  physical_quantity NUMERIC;
  physical_reserved NUMERIC;
  residual_quantity NUMERIC;
  residual_reserved NUMERIC;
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

  SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM("reservedQuantity"), 0)
    INTO physical_quantity, physical_reserved
    FROM "LocationInventory"
    WHERE "warehouseId" = NEW."warehouseId" AND "productId" = NEW."productId"
      AND "locationId" <> target_location;

  residual_quantity := NEW.quantity - physical_quantity;
  residual_reserved := NEW."reservedQuantity" - physical_reserved;

  IF residual_quantity < 0 OR residual_reserved < 0 OR residual_reserved > residual_quantity THEN
    RAISE EXCEPTION 'Insufficient unallocated stock for warehouse-level operation' USING ERRCODE = '23514';
  END IF;

  INSERT INTO "LocationInventory" ("warehouseId", "locationId", "productId", "quantity", "reservedQuantity", "updatedAt")
  VALUES (NEW."warehouseId", target_location, NEW."productId", residual_quantity, residual_reserved, CURRENT_TIMESTAMP)
  ON CONFLICT ("warehouseId", "locationId", "productId") DO UPDATE SET
    "quantity" = EXCLUDED."quantity", "reservedQuantity" = EXCLUDED."reservedQuantity", "updatedAt" = CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;

-- Deferred because a transfer changes two rows within one transaction.
CREATE FUNCTION warehouse_assert_location_balance(w UUID, p UUID) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  q NUMERIC;
  r NUMERIC;
  lq NUMERIC;
  lr NUMERIC;
  n BIGINT;
BEGIN
  SELECT quantity, "reservedQuantity" INTO q, r FROM "Inventory"
  WHERE "warehouseId" = w AND "productId" = p;
  IF NOT FOUND THEN
    RETURN; -- Parent deletion cascades to its location balances.
  END IF;
  SELECT COUNT(*), SUM(quantity), SUM("reservedQuantity") INTO n, lq, lr
  FROM "LocationInventory" WHERE "warehouseId" = w AND "productId" = p;
  IF n = 0 OR lq IS DISTINCT FROM q OR lr IS DISTINCT FROM r THEN
    RAISE EXCEPTION 'Location inventory reconciliation failed' USING ERRCODE = '23514';
  END IF;
END $$;

CREATE FUNCTION warehouse_check_location_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'UPDATE' THEN
    PERFORM warehouse_assert_location_balance(OLD."warehouseId", OLD."productId");
  END IF;
  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    PERFORM warehouse_assert_location_balance(NEW."warehouseId", NEW."productId");
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER warehouse_location_balance_constraint
AFTER INSERT OR UPDATE OR DELETE ON "LocationInventory"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION warehouse_check_location_balance();

COMMIT;
