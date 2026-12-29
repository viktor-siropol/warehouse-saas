BEGIN;
CREATE TABLE "ProductUnitProfile" (
  "organizationId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "baseCode" VARCHAR(16) NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductUnitProfile_pkey" PRIMARY KEY ("organizationId","productId"),
  CONSTRAINT "UnitProfile_code_check" CHECK ("baseCode" COLLATE "C" ~ '^[A-Z][A-Z0-9_]{0,15}$'),
  CONSTRAINT "UnitProfile_version_check" CHECK ("version" >= 0),
  CONSTRAINT "UnitProfile_product_fk" FOREIGN KEY ("organizationId","productId")
    REFERENCES "Product"("organizationId","id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "UnitProfile_base_key" ON "ProductUnitProfile" ("organizationId","productId","baseCode");
CREATE TABLE "ProductPackaging" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "baseCode" VARCHAR(16) NOT NULL,
  "code" VARCHAR(16) NOT NULL,
  "basePerUnit" DECIMAL(18,3) NOT NULL,
  "wholeOnly" BOOLEAN NOT NULL DEFAULT TRUE,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductPackaging_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Packaging_code_check" CHECK ("code" COLLATE "C" ~ '^[A-Z][A-Z0-9_]{0,15}$' AND "code" <> "baseCode"),
  CONSTRAINT "Packaging_factor_check" CHECK ("basePerUnit" > 0 AND "basePerUnit" <> 'NaN'::numeric),
  CONSTRAINT "Packaging_profile_fk" FOREIGN KEY ("organizationId","productId","baseCode")
    REFERENCES "ProductUnitProfile"("organizationId","productId","baseCode") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "Packaging_code_key" ON "ProductPackaging" ("organizationId","productId","code");
COMMIT;
