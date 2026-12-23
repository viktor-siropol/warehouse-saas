import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';

export function normalizeSerialNumber(value: unknown): string {
  if (typeof value !== 'string' || value.length > 128 || Array.from(value).some(character => {
    const code = character.codePointAt(0) ?? 0;
    return code < 32 || (code >= 127 && code <= 159) || (code >= 0xd800 && code <= 0xdfff);
  })) {
    throw new BadRequestException('Serial numbers must contain 1 to 128 characters without control characters');
  }
  const normalized = value.trim();
  if (!normalized) throw new BadRequestException('Serial number cannot be blank');
  return normalized;
}

export function parseReceiptSerialNumbers(value: unknown, quantity: Prisma.Decimal): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    throw new BadRequestException('serialNumbers must contain 1 to 100 entries');
  }
  if (!quantity.eq(value.length)) {
    throw new BadRequestException('Serialized receipt quantity must equal the number of serial numbers');
  }
  const numbers = value.map(normalizeSerialNumber);
  if (new Set(numbers).size !== numbers.length) {
    throw new BadRequestException('Duplicate serial numbers in the same receipt line');
  }
  return numbers;
}

// Only called after the aggregate, location and optional lot credit inside
// the receipt transaction. A serial represents one already-counted unit.
export async function recordSerialReceipt(tx: Prisma.TransactionClient, input: {
  organizationId: string; warehouseId: string; productId: string; lotId?: string;
  locationId?: string; serialNumbers: string[]; userId: string;
  operationId: string; stockMovementId: string; purchaseReceiptId?: string; adjustmentNote?: string;
}) {
  const { organizationId, warehouseId, productId, serialNumbers } = input;
  const location = await tx.warehouseLocation.findFirst({ where: {
    warehouseId, isActive: true, warehouse: { organizationId, isActive: true },
    ...(input.locationId === undefined ? { code: '__SYSTEM_UNALLOCATED__' } : { id: input.locationId }),
  }, select: { id: true } });
  if (!location) throw new ConflictException('Serial receipt location is missing');
  const rows = serialNumbers.map(serialNumber => ({
    id: randomUUID(), organizationId, warehouseId, locationId: location.id,
    productId, lotId: input.lotId ?? null, serialNumber, status: 'AVAILABLE' as const,
  }));
  // A unique index covers the entire product/org lifetime, regardless of
  // warehouse, location or current status. Partial insertion is rolled back.
  const inserted = await tx.productSerial.createMany({ data: rows, skipDuplicates: true });
  if (inserted.count !== rows.length) {
    throw new ConflictException('Serial number already exists for this product');
  }
  await tx.auditLog.createMany({ data: rows.map(row => createAuditLogData({
    organizationId, actorUserId: input.userId, action: input.adjustmentNote === undefined ? AUDIT_ACTION.PRODUCT_SERIAL_RECEIVED : AUDIT_ACTION.PRODUCT_SERIAL_ADJUSTED_IN,
    entityType: AUDIT_ENTITY_TYPE.PRODUCT_SERIAL, entityId: row.id,
    metadata: {
      productId, serialNumber: row.serialNumber, warehouseId, locationId: location.id,
      lotId: row.lotId, quantity: '1', operationId: input.operationId,
      stockMovementId: input.stockMovementId, purchaseReceiptId: input.purchaseReceiptId ?? null,
      ...(input.adjustmentNote === undefined ? {} : { note: input.adjustmentNote }),
    },
  })) });
}
