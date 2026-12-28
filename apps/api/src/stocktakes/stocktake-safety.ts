import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE } from '../audit/audit-log.js';

type Tx = Prisma.TransactionClient;

// Hold the membership row until commit so a concurrent role change cannot split a write.
export async function assertStocktakeWriter(tx: Tx, organizationId: string, userId: string, workerAllowed = false) {
  const rows = await tx.$queryRaw<{ role: string }[]>`
    SELECT "role"::text AS "role" FROM "Membership"
    WHERE "organizationId" = ${organizationId}::uuid AND "userId" = ${userId}::uuid
    FOR SHARE`;
  const role = rows[0]?.role;
  if (!role || !(['OWNER', 'ADMIN', 'MANAGER'].includes(role) || (workerAllowed && role === 'WORKER'))) {
    throw new ForbiddenException('Stocktake permission changed');
  }
}

// The movement ledger is append-only. A receipt and a matching issue change its size.
export async function assertMovementBaseline(tx: Tx, organizationId: string, warehouseId: string, id: string) {
  const start = await tx.auditLog.findFirst({ where: {
    organizationId, entityType: AUDIT_ENTITY_TYPE.STOCKTAKE, entityId: id, action: AUDIT_ACTION.STOCKTAKE_STARTED,
  }, select: { metadata: true } });
  const meta = start?.metadata;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta) || meta.warehouseId !== warehouseId) {
    throw new ConflictException('Missing stocktake start audit');
  }
  // Existing sessions have only the quantity/identity snapshot. Keep their original validation.
  if (!Object.prototype.hasOwnProperty.call(meta, 'movementCount')) return;
  if (meta.movementCount !== await tx.stockMovement.count({ where: { warehouseId } })) {
    throw new ConflictException('Warehouse movements changed since start. Cancel and restart the count.');
  }
}
