BEGIN;
SET LOCAL lock_timeout = '10s';
LOCK TABLE "Inventory", "LocationInventory", "SalesLocationAllocation", "LotInventory" IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "LotInventory" WHERE "reservedQuantity" <> 0) THEN
    RAISE EXCEPTION 'Cannot infer historical lot allocations';
  END IF;
END $$;
CREATE UNIQUE INDEX "SalesLocationAllocation_full_key" ON "SalesLocationAllocation"("salesOrderItemId", "warehouseId", "locationId", "productId");
CREATE TABLE "SalesLotAllocation" (
  "salesOrderItemId" UUID NOT NULL,
  "warehouseId" UUID NOT NULL,
  "locationId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "lotId" UUID NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL,
  CONSTRAINT "SalesLotAllocation_pkey" PRIMARY KEY ("salesOrderItemId", "locationId", "lotId"),
  CONSTRAINT "SalesLotAllocation_positive_check" CHECK (quantity > 0),
  CONSTRAINT "SalesLotAllocation_parent_fkey" FOREIGN KEY ("salesOrderItemId", "warehouseId", "locationId", "productId") REFERENCES "SalesLocationAllocation"("salesOrderItemId", "warehouseId", "locationId", "productId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SalesLotAllocation_stock_fkey" FOREIGN KEY ("warehouseId", "locationId", "productId", "lotId") REFERENCES "LotInventory"("warehouseId", "locationId", "productId", "lotId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "SalesLotAllocation_stock_idx" ON "SalesLotAllocation"("warehouseId", "locationId", "productId", "lotId");

CREATE FUNCTION warehouse_assert_sales_lot_parent(i UUID, l UUID) RETURNS void LANGUAGE plpgsql AS $$
DECLARE q NUMERIC; total NUMERIC;
BEGIN
  SELECT quantity INTO q FROM "SalesLocationAllocation" WHERE "salesOrderItemId" = i AND "locationId" = l;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(SUM(quantity), 0) INTO total FROM "SalesLotAllocation" WHERE "salesOrderItemId" = i AND "locationId" = l;
  IF total > q THEN RAISE EXCEPTION 'Named reservations exceed physical allocation' USING ERRCODE = '23514'; END IF;
END $$;
CREATE FUNCTION warehouse_assert_sales_lot_stock(w UUID, l UUID, p UUID, b UUID) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r NUMERIC; total NUMERIC;
BEGIN
  SELECT "reservedQuantity" INTO r FROM "LotInventory" WHERE "warehouseId" = w AND "locationId" = l AND "productId" = p AND "lotId" = b;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(SUM(quantity), 0) INTO total FROM "SalesLotAllocation" WHERE "warehouseId" = w AND "locationId" = l AND "productId" = p AND "lotId" = b;
  IF total IS DISTINCT FROM r THEN RAISE EXCEPTION 'Named lot reservation reconciliation failed' USING ERRCODE = '23514'; END IF;
END $$;
CREATE FUNCTION warehouse_check_sales_lot_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME <> 'LotInventory' THEN
    IF TG_OP <> 'INSERT' THEN PERFORM warehouse_assert_sales_lot_parent(OLD."salesOrderItemId", OLD."locationId"); END IF;
    IF TG_OP <> 'DELETE' THEN PERFORM warehouse_assert_sales_lot_parent(NEW."salesOrderItemId", NEW."locationId"); END IF;
  END IF;
  IF TG_TABLE_NAME <> 'SalesLocationAllocation' THEN
    IF TG_OP <> 'INSERT' THEN PERFORM warehouse_assert_sales_lot_stock(OLD."warehouseId", OLD."locationId", OLD."productId", OLD."lotId"); END IF;
    IF TG_OP <> 'DELETE' THEN PERFORM warehouse_assert_sales_lot_stock(NEW."warehouseId", NEW."locationId", NEW."productId", NEW."lotId"); END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER warehouse_sales_lot_allocation_constraint AFTER INSERT OR UPDATE OR DELETE ON "SalesLotAllocation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION warehouse_check_sales_lot_allocations();
CREATE CONSTRAINT TRIGGER warehouse_sales_lot_parent_constraint AFTER INSERT OR UPDATE OR DELETE ON "SalesLocationAllocation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION warehouse_check_sales_lot_allocations();
CREATE CONSTRAINT TRIGGER warehouse_sales_lot_stock_constraint AFTER INSERT OR UPDATE OR DELETE ON "LotInventory" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION warehouse_check_sales_lot_allocations();
COMMIT;
