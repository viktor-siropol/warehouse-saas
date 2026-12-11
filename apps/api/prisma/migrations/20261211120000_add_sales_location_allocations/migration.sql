BEGIN;
LOCK TABLE "Inventory", "WarehouseLocation", "LocationInventory", "SalesOrder", "SalesOrderItem" IN SHARE ROW EXCLUSIVE MODE;

-- Prisma DDL start
CREATE TABLE "SalesLocationAllocation" (
    "salesOrderItemId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "SalesLocationAllocation_pkey" PRIMARY KEY ("salesOrderItemId","locationId")
);

CREATE INDEX "SalesLocationAllocation_warehouseId_locationId_productId_idx" ON "SalesLocationAllocation"("warehouseId", "locationId", "productId");

ALTER TABLE "SalesLocationAllocation" ADD CONSTRAINT "SalesLocationAllocation_salesOrderItemId_fkey" FOREIGN KEY ("salesOrderItemId") REFERENCES "SalesOrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SalesLocationAllocation" ADD CONSTRAINT "SalesLocationAllocation_warehouseId_locationId_productId_fkey" FOREIGN KEY ("warehouseId", "locationId", "productId") REFERENCES "LocationInventory"("warehouseId", "locationId", "productId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prisma DDL end

-- Physical reservations are owned by specific order items.
ALTER TABLE "SalesLocationAllocation"
  ADD CONSTRAINT "SalesLocationAllocation_positive_quantity" CHECK (quantity > 0);

CREATE FUNCTION warehouse_assert_sales_allocation_item(item_id UUID) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  item_reserved NUMERIC;
  item_product UUID;
  order_warehouse UUID;
  total NUMERIC;
BEGIN
  SELECT i."reservedQuantity", i."productId", o."warehouseId"
    INTO item_reserved, item_product, order_warehouse
    FROM "SalesOrderItem" i JOIN "SalesOrder" o ON o.id = i."salesOrderId"
    WHERE i.id = item_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(SUM(quantity), 0) INTO total
    FROM "SalesLocationAllocation" WHERE "salesOrderItemId" = item_id;
  IF total > item_reserved OR EXISTS (
    SELECT 1 FROM "SalesLocationAllocation" a
    WHERE a."salesOrderItemId" = item_id
      AND (a."warehouseId" <> order_warehouse OR a."productId" <> item_product)
  ) THEN
    RAISE EXCEPTION 'Invalid sales location allocation for order item' USING ERRCODE = '23514';
  END IF;
END $$;

CREATE FUNCTION warehouse_assert_sales_allocation_stock(w UUID, l UUID, p UUID) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  reserved NUMERIC;
  location_code TEXT;
  total NUMERIC;
BEGIN
  SELECT li."reservedQuantity", wl.code INTO reserved, location_code
    FROM "LocationInventory" li JOIN "WarehouseLocation" wl
      ON wl."warehouseId" = li."warehouseId" AND wl.id = li."locationId"
    WHERE li."warehouseId" = w AND li."locationId" = l AND li."productId" = p;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(SUM(quantity), 0) INTO total FROM "SalesLocationAllocation"
    WHERE "warehouseId" = w AND "locationId" = l AND "productId" = p;
  IF (location_code = '__SYSTEM_UNALLOCATED__' AND total <> 0)
     OR (location_code <> '__SYSTEM_UNALLOCATED__' AND total IS DISTINCT FROM reserved) THEN
    RAISE EXCEPTION 'Physical reservation allocation mismatch' USING ERRCODE = '23514';
  END IF;
END $$;

CREATE FUNCTION warehouse_check_sales_allocations() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'SalesOrderItem' THEN
    IF TG_OP <> 'INSERT' THEN
      PERFORM warehouse_assert_sales_allocation_item(OLD.id);
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM warehouse_assert_sales_allocation_item(NEW.id);
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      PERFORM warehouse_assert_sales_allocation_stock(OLD."warehouseId", OLD."locationId", OLD."productId");
      IF TG_TABLE_NAME = 'SalesLocationAllocation' THEN
        PERFORM warehouse_assert_sales_allocation_item(OLD."salesOrderItemId");
      END IF;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      PERFORM warehouse_assert_sales_allocation_stock(NEW."warehouseId", NEW."locationId", NEW."productId");
      IF TG_TABLE_NAME = 'SalesLocationAllocation' THEN
        PERFORM warehouse_assert_sales_allocation_item(NEW."salesOrderItemId");
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER warehouse_sales_allocation_constraint
AFTER INSERT OR UPDATE OR DELETE ON "SalesLocationAllocation"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION warehouse_check_sales_allocations();

CREATE CONSTRAINT TRIGGER warehouse_sales_location_stock_constraint
AFTER INSERT OR UPDATE OR DELETE ON "LocationInventory"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION warehouse_check_sales_allocations();

CREATE CONSTRAINT TRIGGER warehouse_sales_item_allocation_constraint
AFTER INSERT OR UPDATE OR DELETE ON "SalesOrderItem"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION warehouse_check_sales_allocations();

-- Previously reserved units remain in the system location.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "LocationInventory" li
    JOIN "WarehouseLocation" l ON l."warehouseId" = li."warehouseId" AND l.id = li."locationId"
    WHERE l.code <> '__SYSTEM_UNALLOCATED__' AND li."reservedQuantity" <> 0
  ) THEN
    RAISE EXCEPTION 'Physical reservations exist without order allocations';
  END IF;
END $$;

COMMIT;
