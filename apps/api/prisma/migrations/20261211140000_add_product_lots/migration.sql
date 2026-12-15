BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "ProductLot" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "code" VARCHAR(128) NOT NULL,
  "expiryDate" DATE,
  "recalledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductLot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProductLot_code_check" CHECK (btrim("code") <> '' AND "code" = btrim("code"))
);
CREATE UNIQUE INDEX "ProductLot_organizationId_productId_code_key" ON "ProductLot"("organizationId", "productId", "code");
CREATE UNIQUE INDEX "ProductLot_productId_id_key" ON "ProductLot"("productId", "id");
CREATE INDEX "ProductLot_organizationId_productId_expiryDate_idx" ON "ProductLot"("organizationId", "productId", "expiryDate");
ALTER TABLE "ProductLot" ADD CONSTRAINT "ProductLot_organizationId_productId_fkey"
  FOREIGN KEY ("organizationId", "productId") REFERENCES "Product"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "LotInventory" (
  "warehouseId" UUID NOT NULL,
  "locationId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "lotId" UUID NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
  "reservedQuantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LotInventory_pkey" PRIMARY KEY ("warehouseId", "locationId", "productId", "lotId"),
  CONSTRAINT "LotInventory_balance_check" CHECK ("quantity" >= 0 AND "reservedQuantity" >= 0 AND "reservedQuantity" <= "quantity")
);
CREATE INDEX "LotInventory_productId_lotId_idx" ON "LotInventory"("productId", "lotId");
ALTER TABLE "LotInventory" ADD CONSTRAINT "LotInventory_warehouseId_locationId_productId_fkey"
  FOREIGN KEY ("warehouseId", "locationId", "productId") REFERENCES "LocationInventory"("warehouseId", "locationId", "productId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LotInventory" ADD CONSTRAINT "LotInventory_productId_lotId_fkey"
  FOREIGN KEY ("productId", "lotId") REFERENCES "ProductLot"("productId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- All existing stock remains untracked. No historical batch or expiry is invented.
-- Named lots are a subset of a location balance; the remainder is untracked.
-- Future lot-aware application writers must serialize on the same Inventory row.
CREATE FUNCTION warehouse_assert_lot_balance(w UUID, l UUID, p UUID) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  q NUMERIC;
  r NUMERIC;
  lq NUMERIC;
  lr NUMERIC;
BEGIN
  SELECT quantity, "reservedQuantity" INTO q, r FROM "LocationInventory"
    WHERE "warehouseId" = w AND "locationId" = l AND "productId" = p;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM("reservedQuantity"), 0) INTO lq, lr
    FROM "LotInventory" WHERE "warehouseId" = w AND "locationId" = l AND "productId" = p;
  IF lq > q OR lr > r OR (r - lr) > (q - lq) THEN
    RAISE EXCEPTION 'Lot inventory reconciliation failed' USING ERRCODE = '23514';
  END IF;
END $$;

CREATE FUNCTION warehouse_check_lot_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM warehouse_assert_lot_balance(OLD."warehouseId", OLD."locationId", OLD."productId");
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM warehouse_assert_lot_balance(NEW."warehouseId", NEW."locationId", NEW."productId");
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER warehouse_lot_balance_constraint
AFTER INSERT OR UPDATE OR DELETE ON "LotInventory"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION warehouse_check_lot_balance();

CREATE CONSTRAINT TRIGGER warehouse_location_lot_balance_constraint
AFTER INSERT OR UPDATE OR DELETE ON "LocationInventory"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION warehouse_check_lot_balance();

COMMIT;
