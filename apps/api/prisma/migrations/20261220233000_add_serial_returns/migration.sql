BEGIN;

CREATE TYPE "SerialReturnStatus" AS ENUM ('AUTHORIZED', 'RECEIVED', 'RESTOCKED', 'DISPOSED');
CREATE UNIQUE INDEX "ProductSerial_org_product_id_key" ON "ProductSerial" ("organizationId", "productId", "id");

CREATE TABLE "SerialReturn" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "serialId" UUID NOT NULL,
    "shipmentEventId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "restockLocationId" UUID,
    "reason" VARCHAR(500) NOT NULL,
    "status" "SerialReturnStatus" NOT NULL DEFAULT 'AUTHORIZED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    CONSTRAINT "SerialReturn_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SerialReturn_serial_fkey" FOREIGN KEY ("organizationId", "productId", "serialId")
        REFERENCES "ProductSerial" ("organizationId", "productId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "SerialReturn_shipment_fkey" FOREIGN KEY ("shipmentEventId")
        REFERENCES "AuditLog" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "SerialReturn_warehouse_fkey" FOREIGN KEY ("organizationId", "warehouseId")
        REFERENCES "Warehouse" ("organizationId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "SerialReturn_location_fkey" FOREIGN KEY ("warehouseId", "restockLocationId")
        REFERENCES "WarehouseLocation" ("warehouseId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "SerialReturn_lifecycle_check" CHECK (
        ("status" = 'AUTHORIZED' AND "receivedAt" IS NULL AND "resolvedAt" IS NULL AND "restockLocationId" IS NULL)
        OR ("status" = 'RECEIVED' AND "receivedAt" IS NOT NULL AND "resolvedAt" IS NULL AND "restockLocationId" IS NULL)
        OR ("status" = 'RESTOCKED' AND "receivedAt" IS NOT NULL AND "resolvedAt" IS NOT NULL AND "restockLocationId" IS NOT NULL)
        OR ("status" = 'DISPOSED' AND "receivedAt" IS NOT NULL AND "resolvedAt" IS NOT NULL AND "restockLocationId" IS NULL)
    )
);
CREATE UNIQUE INDEX "SerialReturn_shipmentEventId_key" ON "SerialReturn" ("shipmentEventId");
CREATE INDEX "SerialReturn_scope_idx" ON "SerialReturn" ("organizationId", "productId", "serialId", "createdAt");

COMMIT;
