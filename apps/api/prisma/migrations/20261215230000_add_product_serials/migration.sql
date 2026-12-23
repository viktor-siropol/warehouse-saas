BEGIN;
SET LOCAL lock_timeout = '10s';
CREATE TYPE "ProductSerialStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'SHIPPED', 'ISSUED', 'QUARANTINED', 'DISPOSED');
CREATE UNIQUE INDEX "Warehouse_organizationId_id_key" ON "Warehouse"("organizationId", "id");
CREATE TABLE "ProductSerial" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "serialNumber" VARCHAR(128) NOT NULL,
  "lotId" UUID,
  "warehouseId" UUID,
  "locationId" UUID,
  "salesOrderItemId" UUID,
  "status" "ProductSerialStatus" NOT NULL DEFAULT 'AVAILABLE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductSerial_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProductSerial_number_check" CHECK ("serialNumber" = btrim("serialNumber") AND "serialNumber" <> '' AND "serialNumber" !~ '[[:cntrl:]]'),
  CONSTRAINT "ProductSerial_state_check" CHECK (
    (("status" IN ('AVAILABLE', 'RESERVED', 'QUARANTINED') AND "warehouseId" IS NOT NULL AND "locationId" IS NOT NULL)
      OR ("status" IN ('SHIPPED', 'ISSUED', 'DISPOSED') AND "warehouseId" IS NULL AND "locationId" IS NULL))
    AND (("status" = 'RESERVED') = ("salesOrderItemId" IS NOT NULL))
  ),
  CONSTRAINT "ProductSerial_product_fkey" FOREIGN KEY ("organizationId", "productId") REFERENCES "Product"("organizationId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "ProductSerial_warehouse_fkey" FOREIGN KEY ("organizationId", "warehouseId") REFERENCES "Warehouse"("organizationId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "ProductSerial_lot_fkey" FOREIGN KEY ("productId", "lotId") REFERENCES "ProductLot"("productId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "ProductSerial_location_stock_fkey" FOREIGN KEY ("warehouseId", "locationId", "productId") REFERENCES "LocationInventory"("warehouseId", "locationId", "productId") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT "ProductSerial_lot_stock_fkey" FOREIGN KEY ("warehouseId", "locationId", "productId", "lotId") REFERENCES "LotInventory"("warehouseId", "locationId", "productId", "lotId") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT "ProductSerial_allocation_fkey" FOREIGN KEY ("salesOrderItemId", "warehouseId", "locationId", "productId") REFERENCES "SalesLocationAllocation"("salesOrderItemId", "warehouseId", "locationId", "productId") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT "ProductSerial_lot_allocation_fkey" FOREIGN KEY ("salesOrderItemId", "locationId", "lotId") REFERENCES "SalesLotAllocation"("salesOrderItemId", "locationId", "lotId") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX "ProductSerial_organizationId_productId_serialNumber_key" ON "ProductSerial"("organizationId", "productId", "serialNumber");
CREATE INDEX "ProductSerial_stock_idx" ON "ProductSerial"("warehouseId", "locationId", "productId", "lotId");
CREATE INDEX "ProductSerial_allocation_idx" ON "ProductSerial"("salesOrderItemId", "locationId", "lotId");
CREATE INDEX "ProductSerial_lot_idx" ON "ProductSerial"("productId", "lotId");
CREATE INDEX "ProductSerial_warehouse_idx" ON "ProductSerial"("organizationId", "warehouseId");

-- A serial represents one unit already counted in location stock, optionally in a lot.
-- Quarantined stock counts as on-hand, but must be excluded by future availability helpers.
-- No historical serials are invented. Existing stock remains non-serialized.
CREATE FUNCTION warehouse_assert_serial_stock(w UUID, l UUID, p UUID) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE q NUMERIC; r NUMERIC; lq NUMERIC; lr NUMERIC;
BEGIN
  IF w IS NULL OR l IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM "ProductSerial" WHERE "warehouseId" = w AND "locationId" = l AND "productId" = p) THEN RETURN; END IF;
  SELECT quantity, "reservedQuantity" INTO q, r FROM "LocationInventory"
    WHERE "warehouseId" = w AND "locationId" = l AND "productId" = p FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Serial location stock missing' USING ERRCODE = '23514'; END IF;
  SELECT COALESCE(SUM(quantity),0), COALESCE(SUM("reservedQuantity"),0) INTO lq, lr
    FROM "LotInventory" WHERE "warehouseId" = w AND "locationId" = l AND "productId" = p;
  IF EXISTS (
    WITH serial_groups AS (
      SELECT "lotId", COUNT(*) FILTER (WHERE status = 'RESERVED') AS reserved,
        COUNT(*) FILTER (WHERE status <> 'RESERVED') AS unreserved
      FROM "ProductSerial" WHERE "warehouseId" = w AND "locationId" = l AND "productId" = p GROUP BY "lotId"
    )
    SELECT 1 FROM serial_groups s
    LEFT JOIN "LotInventory" b ON b."warehouseId" = w AND b."locationId" = l AND b."productId" = p AND b."lotId" = s."lotId"
    WHERE (s."lotId" IS NOT NULL AND b."lotId" IS NULL)
      OR s.reserved > CASE WHEN s."lotId" IS NULL THEN r-lr ELSE b."reservedQuantity" END
      OR s.unreserved > CASE WHEN s."lotId" IS NULL THEN (q-lq)-(r-lr) ELSE b.quantity-b."reservedQuantity" END
  ) THEN RAISE EXCEPTION 'Serial stock exceeds its reserved or unreserved balance' USING ERRCODE = '23514'; END IF;
END $$;

CREATE FUNCTION warehouse_assert_serial_allocation(i UUID, l UUID) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE q NUMERIC; named NUMERIC;
BEGIN
  IF i IS NULL OR l IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM "ProductSerial" WHERE "salesOrderItemId" = i AND "locationId" = l) THEN RETURN; END IF;
  SELECT quantity INTO q FROM "SalesLocationAllocation" WHERE "salesOrderItemId" = i AND "locationId" = l FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Serial allocation missing' USING ERRCODE = '23514'; END IF;
  SELECT COALESCE(SUM(quantity),0) INTO named FROM "SalesLotAllocation" WHERE "salesOrderItemId" = i AND "locationId" = l;
  IF EXISTS (
    WITH serial_groups AS (
      SELECT "lotId", COUNT(*) AS units FROM "ProductSerial" WHERE "salesOrderItemId" = i AND "locationId" = l GROUP BY "lotId"
    )
    SELECT 1 FROM serial_groups s LEFT JOIN "SalesLotAllocation" a
      ON a."salesOrderItemId" = i AND a."locationId" = l AND a."lotId" = s."lotId"
    WHERE (s."lotId" IS NOT NULL AND a."lotId" IS NULL)
      OR s.units > CASE WHEN s."lotId" IS NULL THEN q-named ELSE a.quantity END
  ) THEN RAISE EXCEPTION 'Serial reservation exceeds its order allocation' USING ERRCODE = '23514'; END IF;
END $$;

CREATE FUNCTION warehouse_check_serial_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM warehouse_assert_serial_stock(OLD."warehouseId", OLD."locationId", OLD."productId"); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM warehouse_assert_serial_stock(NEW."warehouseId", NEW."locationId", NEW."productId"); END IF;
  RETURN NULL;
END $$;
CREATE FUNCTION warehouse_check_serial_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM warehouse_assert_serial_allocation(OLD."salesOrderItemId", OLD."locationId"); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM warehouse_assert_serial_allocation(NEW."salesOrderItemId", NEW."locationId"); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER warehouse_serial_stock_constraint AFTER INSERT OR UPDATE OR DELETE ON "ProductSerial" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION warehouse_check_serial_stock();
CREATE CONSTRAINT TRIGGER warehouse_location_serial_constraint AFTER INSERT OR UPDATE OR DELETE ON "LocationInventory" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION warehouse_check_serial_stock();
CREATE CONSTRAINT TRIGGER warehouse_lot_serial_constraint AFTER INSERT OR UPDATE OR DELETE ON "LotInventory" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION warehouse_check_serial_stock();
CREATE CONSTRAINT TRIGGER warehouse_serial_allocation_constraint AFTER INSERT OR UPDATE OR DELETE ON "ProductSerial" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION warehouse_check_serial_allocation();
CREATE CONSTRAINT TRIGGER warehouse_serial_parent_constraint AFTER INSERT OR UPDATE OR DELETE ON "SalesLocationAllocation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION warehouse_check_serial_allocation();
CREATE CONSTRAINT TRIGGER warehouse_serial_lot_allocation_constraint AFTER INSERT OR UPDATE OR DELETE ON "SalesLotAllocation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION warehouse_check_serial_allocation();
COMMIT;
