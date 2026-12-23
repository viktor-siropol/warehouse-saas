import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, WarehouseLocationKind } from '../generated/prisma/client.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';

type Tx = Prisma.TransactionClient;

// A DATE is valid through the end of that UTC calendar day.
export function parseExpiryDate(value: string | undefined): Date | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) {
    throw new BadRequestException('expiryDate must be a valid YYYY-MM-DD date');
  }
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('expiryDate must be a valid YYYY-MM-DD date');
  }
  return date;
}

export async function assertUntrackedLocationAvailable(
  tx: Tx, warehouseId: string, locationId: string, productId: string, quantity: Prisma.Decimal, selectedIds: string[] = [],
) {
  const where = { warehouseId, locationId, productId };
  const stock = await tx.locationInventory.findUnique({
    where: { warehouseId_locationId_productId: where },
    select: { quantity: true, reservedQuantity: true },
  });
  if (!stock) throw new ConflictException('Insufficient untracked stock');
  const lots = await tx.lotInventory.aggregate({ where, _sum: { quantity: true, reservedQuantity: true } });
  // Serialized units without a named lot are part of the untracked balance,
  // but cannot be spent by quantity-only operations.
  const serials = await tx.productSerial.count({ where: {
    ...where, lotId: null, status: { not: 'RESERVED' }, id: { notIn: selectedIds },
  } });
  const available = stock.quantity.minus(stock.reservedQuantity)
    .minus(lots._sum.quantity ?? 0).plus(lots._sum.reservedQuantity ?? 0).minus(serials);
  if (available.lt(quantity)) {
    throw new ConflictException('Insufficient untracked stock; named lots or serials require a tracked operation');
  }
}

// Caller already wrote the aggregate Inventory row and any receiving transfer
// in the same serializable transaction. Never call outside that transaction.
export async function recordLotReceipt(tx: Tx, input: {
  organizationId: string; warehouseId: string; productId: string; lotId: string;
  locationId?: string; quantity: Prisma.Decimal; userId: string;
  operationId: string; stockMovementId: string; purchaseReceiptId?: string;
}) {
  const { organizationId, warehouseId, productId, lotId, quantity } = input;
  const lot = await tx.productLot.findFirst({ where: { id: lotId, organizationId, productId } });
  if (!lot) throw new NotFoundException('Lot not found for this product in this organization');
  if (lot.recalledAt) throw new ConflictException('Recalled lot cannot be received');
  if (lot.expiryDate && lot.expiryDate.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10)) {
    throw new ConflictException('Expired lot cannot be received');
  }
  const location = await tx.warehouseLocation.findFirst({ where: {
    warehouseId, isActive: true, warehouse: { organizationId, isActive: true },
    ...(input.locationId === undefined ? { code: '__SYSTEM_UNALLOCATED__' } : { id: input.locationId }),
  }, select: { id: true } });
  if (!location) throw new ConflictException('Receipt location is missing');
  await assertUntrackedLocationAvailable(tx, warehouseId, location.id, productId, quantity);
  const key = { warehouseId, locationId: location.id, productId, lotId };
  await tx.lotInventory.upsert({
    where: { warehouseId_locationId_productId_lotId: key },
    create: { ...key, quantity }, update: { quantity: { increment: quantity } },
  });
  await tx.auditLog.create({ data: createAuditLogData({
    organizationId, actorUserId: input.userId,
    action: AUDIT_ACTION.PRODUCT_LOT_RECEIVED, entityType: AUDIT_ENTITY_TYPE.PRODUCT_LOT,
    entityId: lotId, metadata: { productId, warehouseId, locationId: location.id,
      quantity: quantity.toString(), operationId: input.operationId,
      stockMovementId: input.stockMovementId, purchaseReceiptId: input.purchaseReceiptId ?? null },
  }) });
}

// All quantity writers must run inside the existing serializable stock transaction.
// A named lot is a subset of LocationInventory, not additional warehouse stock.
export async function requireStockLot(tx: Tx, organizationId: string, productId: string,
  lotId: string, requireUsable: boolean) {
  const lot = await tx.productLot.findFirst({ where: { id: lotId, organizationId, productId } });
  if (!lot) throw new NotFoundException('Lot not found for this product in this organization');
  if (requireUsable && (lot.recalledAt || (lot.expiryDate &&
      lot.expiryDate.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10)))) {
    throw new ConflictException('Expired or recalled lot cannot be used for this operation');
  }
  return lot;
}

export async function debitLot(tx: Tx, warehouseId: string, locationId: string,
  productId: string, lotId: string, quantity: Prisma.Decimal, selectedIds: string[] = []) {
  const key = { warehouseId, locationId, productId, lotId };
  const where = { warehouseId_locationId_productId_lotId: key };
  const row = await tx.lotInventory.findUnique({ where });
  const serials = await tx.productSerial.count({ where: { ...key, status: { not: 'RESERVED' }, id: { notIn: selectedIds } } });
  if (!row || row.quantity.minus(row.reservedQuantity).minus(serials).lt(quantity)) {
    throw new ConflictException('Insufficient available non-serialized stock in this lot and location');
  }
  await tx.lotInventory.update({ where, data: { quantity: { decrement: quantity } } });
}

export async function creditLot(tx: Tx, warehouseId: string, locationId: string,
  productId: string, lotId: string, quantity: Prisma.Decimal) {
  const key = { warehouseId, locationId, productId, lotId };
  await tx.lotInventory.upsert({ where: { warehouseId_locationId_productId_lotId: key },
    create: { ...key, quantity }, update: { quantity: { increment: quantity } } });
}

async function requireLotLocation(tx: Tx, organizationId: string, warehouseId: string,
  locationId: string | undefined, storageOnly: boolean) {
  const location = await tx.warehouseLocation.findFirst({ where: {
    warehouseId, isActive: true, warehouse: { organizationId, isActive: true },
    ...(locationId === undefined ? { code: '__SYSTEM_UNALLOCATED__' } : { id: locationId }),
  } });
  if (!location) throw new NotFoundException('Location not found in this active warehouse');
  if (storageOnly && location.kind !== WarehouseLocationKind.STORAGE) {
    throw new BadRequestException('This operation requires a storage location');
  }
  return location;
}

// Debit before the aggregate quantity decreases. For physical locations the
// aggregate trigger computes the unallocated remainder from the new physical sum.
export async function debitWarehouseLot(tx: Tx, input: {
  organizationId: string; warehouseId: string; productId: string; lotId?: string;
  locationId?: string; quantity: Prisma.Decimal; requireUsable: boolean; selectedIds?: string[];
}) {
  const { organizationId, warehouseId, productId, lotId, quantity } = input;
  if (lotId !== undefined) await requireStockLot(tx, organizationId, productId, lotId, input.requireUsable);
  const locked = await tx.inventory.updateMany({ where: { warehouseId, productId }, data: { updatedAt: new Date() } });
  if (locked.count !== 1) throw new ConflictException('Insufficient available stock');
  const location = await requireLotLocation(tx, organizationId, warehouseId, input.locationId, input.requireUsable);
  if (lotId === undefined) {
    await assertUntrackedLocationAvailable(tx, warehouseId, location.id, productId, quantity, input.selectedIds);
  } else {
    await debitLot(tx, warehouseId, location.id, productId, lotId, quantity, input.selectedIds);
  }
  if (location.code !== '__SYSTEM_UNALLOCATED__') {
    await tx.locationInventory.update({ where: { warehouseId_locationId_productId: {
      warehouseId, locationId: location.id, productId,
    } }, data: { quantity: { decrement: quantity } } });
  }
  return location.id;
}

// Credit after the aggregate increase has created/increased the system balance.
// Move only the newly added untracked quantity into an optional storage bin,
// then label it with the original lot. No synthetic receipt or extra movement.
export async function creditWarehouseLot(tx: Tx, input: {
  organizationId: string; warehouseId: string; productId: string; lotId?: string;
  locationId?: string; quantity: Prisma.Decimal;
}) {
  const { organizationId, warehouseId, productId, lotId, quantity } = input;
  if (lotId !== undefined) await requireStockLot(tx, organizationId, productId, lotId, true);
  const system = await requireLotLocation(tx, organizationId, warehouseId, undefined, true);
  const location = input.locationId === undefined ? system :
    await requireLotLocation(tx, organizationId, warehouseId, input.locationId, true);
  await assertUntrackedLocationAvailable(tx, warehouseId, system.id, productId, quantity);
  if (location.id !== system.id) {
    await tx.locationInventory.update({ where: { warehouseId_locationId_productId: {
      warehouseId, locationId: system.id, productId,
    } }, data: { quantity: { decrement: quantity } } });
    const key = { warehouseId, locationId: location.id, productId };
    await tx.locationInventory.upsert({ where: { warehouseId_locationId_productId: key },
      create: { ...key, quantity }, update: { quantity: { increment: quantity } } });
  }
  if (lotId !== undefined) await creditLot(tx, warehouseId, location.id, productId, lotId, quantity);
  return location.id;
}
