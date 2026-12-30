BEGIN;
CREATE TABLE "IntegrationApiKey" (
 "id" UUID PRIMARY KEY,
 "organizationId" UUID NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
 "name" VARCHAR(100) NOT NULL CHECK (btrim("name") <> ''),
 "prefix" VARCHAR(32) NOT NULL CHECK ("prefix" ~ '^[A-Za-z0-9_-]{8,32}$'),
 "secretHash" VARCHAR(64) NOT NULL CHECK ("secretHash" ~ '^[0-9a-f]{64}$'),
 "scopes" TEXT[] NOT NULL CHECK (cardinality("scopes") > 0 AND array_position("scopes",NULL) IS NULL AND NOT ('' = ANY("scopes"))),
 "expiresAt" TIMESTAMP(3), "lastUsedAt" TIMESTAMP(3), "revokedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "IntegrationApiKey_prefix_key" ON "IntegrationApiKey"("prefix");
CREATE UNIQUE INDEX "IntegrationApiKey_secretHash_key" ON "IntegrationApiKey"("secretHash");
CREATE INDEX "IntegrationApiKey_organizationId_revokedAt_idx" ON "IntegrationApiKey"("organizationId","revokedAt");
CREATE TABLE "WebhookSubscription" (
 "id" UUID PRIMARY KEY,
 "organizationId" UUID NOT NULL REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
 "name" VARCHAR(100) NOT NULL CHECK (btrim("name") <> ''),
 "endpoint" VARCHAR(2048) NOT NULL CHECK ("endpoint" ~ '^https://[^[:space:]]+$'),
 "eventTypes" TEXT[] NOT NULL CHECK (cardinality("eventTypes") > 0 AND array_position("eventTypes",NULL) IS NULL AND NOT ('' = ANY("eventTypes"))),
 "signingSecretRef" VARCHAR(512) NOT NULL CHECK (btrim("signingSecretRef") <> ''),
 "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE ("organizationId","id")
);
CREATE INDEX "WebhookSubscription_organizationId_isActive_idx" ON "WebhookSubscription"("organizationId","isActive");
CREATE TABLE "WebhookDelivery" (
 "id" UUID PRIMARY KEY,
 "organizationId" UUID NOT NULL, "subscriptionId" UUID NOT NULL, "eventId" UUID NOT NULL,
 "eventType" VARCHAR(120) NOT NULL CHECK (btrim("eventType") <> ''),
 "payload" JSONB NOT NULL,
 "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','PROCESSING','RETRY','DELIVERED','FAILED','CANCELLED')),
 "attemptCount" INTEGER NOT NULL DEFAULT 0 CHECK ("attemptCount" >= 0),
 "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "lockedUntil" TIMESTAMP(3), "deliveredAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE ("organizationId","id"), UNIQUE ("subscriptionId","eventId"),
 FOREIGN KEY ("organizationId","subscriptionId") REFERENCES "WebhookSubscription"("organizationId","id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX "WebhookDelivery_status_nextAttemptAt_idx" ON "WebhookDelivery"("status","nextAttemptAt");
CREATE TABLE "WebhookAttempt" (
 "id" UUID PRIMARY KEY,
 "organizationId" UUID NOT NULL, "deliveryId" UUID NOT NULL,
 "attemptNo" INTEGER NOT NULL CHECK ("attemptNo">0),
 "httpStatus" INTEGER CHECK ("httpStatus" BETWEEN 100 AND 599),
 "errorCode" VARCHAR(80),
 "durationMs" INTEGER NOT NULL CHECK ("durationMs">=0),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("deliveryId","attemptNo"),
 FOREIGN KEY ("organizationId","deliveryId") REFERENCES "WebhookDelivery"("organizationId","id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX "WebhookAttempt_organizationId_createdAt_idx" ON "WebhookAttempt"("organizationId","createdAt");
COMMIT;
