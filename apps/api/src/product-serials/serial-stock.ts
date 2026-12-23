import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { ProductSerial } from '../generated/prisma/client.js';
import { AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';

// Exact units must all be available in the requested stock bucket. No fallback
// to ordinary stock, another lot, another location or another organization.
export async function selectSerialStock(tx: Prisma.TransactionClient, input: {
  organizationId: string; warehouseId: string; productId: string; locationId?: string;
  lotId?: string; serialNumbers: string[];
}): Promise<ProductSerial[]> {
  const { organizationId, warehouseId, productId, serialNumbers } = input;
  const location = await tx.warehouseLocation.findFirst({ where: {
    warehouseId, isActive: true, warehouse: { organizationId, isActive: true },
    ...(input.locationId === undefined ? { code: '__SYSTEM_UNALLOCATED__' } : { id: input.locationId }),
  }, select: { id: true } });
  if (!location) throw new NotFoundException('Location not found in this active warehouse');
  const rows = await tx.productSerial.findMany({ where: {
    organizationId, productId, warehouseId, locationId: location.id,
    lotId: input.lotId ?? null, status: 'AVAILABLE', salesOrderItemId: null,
    serialNumber: { in: serialNumbers },
  } });
  if (rows.length !== serialNumbers.length) throw new ConflictException('One or more serials are unavailable in the specified stock');
  return rows;
}

// The aggregate/lot/location debits and credits are made by existing stock
// helpers in the same serializable transaction. Deferred database constraints
// validate the final location and lot balances when the transaction commits.
export async function changeSerialStock(tx: Prisma.TransactionClient, rows: ProductSerial[], input: {
  organizationId: string; userId: string; operationId: string;
  action: 'PRODUCT_SERIAL_LOCATION_TRANSFERRED' | 'PRODUCT_SERIAL_TRANSFERRED' | 'PRODUCT_SERIAL_ISSUED' | 'PRODUCT_SERIAL_ADJUSTED_OUT';
  status: 'AVAILABLE' | 'ISSUED' | 'DISPOSED';
  warehouseId: string | null; locationId: string | null;
  stockMovementId?: string; destinationStockMovementId?: string; note?: string;
}) {
  for (const row of rows) {
    const changed = await tx.productSerial.updateMany({ where: {
      id: row.id, organizationId: input.organizationId, productId: row.productId,
      warehouseId: row.warehouseId, locationId: row.locationId, lotId: row.lotId,
      status: 'AVAILABLE', salesOrderItemId: null,
    }, data: { warehouseId: input.warehouseId, locationId: input.locationId, status: input.status } });
    if (changed.count !== 1) throw new ConflictException('Serial changed concurrently');
  }
  await tx.auditLog.createMany({ data: rows.map(row => createAuditLogData({
    organizationId: input.organizationId, actorUserId: input.userId,
    entityId: row.id, entityType: AUDIT_ENTITY_TYPE.PRODUCT_SERIAL, action: input.action,
    metadata: {
      productId: row.productId, serialNumber: row.serialNumber, lotId: row.lotId, quantity: '1',
      operationId: input.operationId, fromWarehouseId: row.warehouseId, fromLocationId: row.locationId,
      toWarehouseId: input.warehouseId, toLocationId: input.locationId,
      previousStatus: row.status, status: input.status, stockMovementId: input.stockMovementId ?? null,
      destinationStockMovementId: input.destinationStockMovementId ?? null, note: input.note ?? null,
    },
  })) });
}
