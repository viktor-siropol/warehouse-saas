import { assertUntrackedLocationAvailable, requireStockLot } from '../product-lots/lot-stock.js';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, WarehouseLocationKind } from '../generated/prisma/client.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import { UNALLOCATED_CODE } from '../inventory/location-stock.js';

type Tx = Prisma.TransactionClient;
type Item = { id: string; productId: string; reservedQuantity: Prisma.Decimal };
type Decimal = Prisma.Decimal;

function stockKey(warehouseId: string, locationId: string, productId: string) {
  return { warehouseId_locationId_productId: { warehouseId, locationId, productId } };
}

function allocationKey(salesOrderItemId: string, locationId: string) {
  return { salesOrderItemId_locationId: { salesOrderItemId, locationId } };
}

export async function lockStock(tx: Tx, warehouseId: string, productId: string) {
  const locked = await tx.inventory.updateMany({
    where: { warehouseId, productId },
    data: { updatedAt: new Date() },
  });
  if (locked.count !== 1) throw new ConflictException('Inventory is missing');
}

export async function allocatedQuantity(tx: Tx, salesOrderItemId: string) {
  const result = await tx.salesLocationAllocation.aggregate({
    where: { salesOrderItemId },
    _sum: { quantity: true },
  });
  return result._sum.quantity ?? new Prisma.Decimal(0);
}

async function addAllocation(tx: Tx, warehouseId: string, item: Item, locationId: string, quantity: Decimal) {
  await tx.salesLocationAllocation.upsert({
    where: allocationKey(item.id, locationId),
    create: { salesOrderItemId: item.id, warehouseId, productId: item.productId, locationId, quantity },
    update: { quantity: { increment: quantity } },
  });
}

async function subtractAllocation(tx: Tx, item: Item, locationId: string, quantity: Decimal, current: Decimal) {
  if (current.lt(quantity)) throw new ConflictException('Insufficient allocation for this order item');
  if (current.eq(quantity)) {
    await tx.salesLocationAllocation.delete({ where: allocationKey(item.id, locationId) });
  } else {
    await tx.salesLocationAllocation.update({
      where: allocationKey(item.id, locationId), data: { quantity: { decrement: quantity } },
    });
  }
}

type LotPart = { lotId: string; quantity: Decimal };
type LotTrace = { lotId: string; locationId: string; quantity: string };
type LotDate = { id: string; expiryDate: Date | null; createdAt: Date; recalledAt: Date | null };
const zero = () => new Prisma.Decimal(0);
const min = (a: Decimal, b: Decimal) => a.lt(b) ? a : b;
const today = () => new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
function usable(lot: LotDate, day: Date) {
  return !lot.recalledAt && (!lot.expiryDate || lot.expiryDate >= day);
}
function fefoCompare(a: LotDate, b: LotDate) {
  return (a.expiryDate?.getTime() ?? Infinity) - (b.expiryDate?.getTime() ?? Infinity)
    || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}
function namedKey(item: Item, locationId: string, lotId: string) {
  return { salesOrderItemId_locationId_lotId: { salesOrderItemId: item.id, locationId, lotId } };
}
function lotKey(warehouseId: string, locationId: string, productId: string, lotId: string) {
  return { warehouseId_locationId_productId_lotId: { warehouseId, locationId, productId, lotId } };
}
async function addNamed(tx: Tx, warehouseId: string, item: Item, locationId: string, part: LotPart) {
  await tx.salesLotAllocation.upsert({ where: namedKey(item, locationId, part.lotId),
    create: { salesOrderItemId: item.id, warehouseId, locationId, productId: item.productId, lotId: part.lotId, quantity: part.quantity },
    update: { quantity: { increment: part.quantity } } });
}
async function subtractNamed(tx: Tx, warehouseId: string, item: Item, locationId: string, part: LotPart, consume: boolean) {
  const where = namedKey(item, locationId, part.lotId);
  const row = await tx.salesLotAllocation.findUniqueOrThrow({ where });
  if (row.quantity.lt(part.quantity)) throw new ConflictException('Insufficient named allocation');
  if (row.quantity.eq(part.quantity)) await tx.salesLotAllocation.delete({ where });
  else await tx.salesLotAllocation.update({ where, data: { quantity: { decrement: part.quantity } } });
  await tx.lotInventory.update({ where: lotKey(warehouseId, locationId, item.productId, part.lotId), data: {
    reservedQuantity: { decrement: part.quantity },
    ...(consume ? { quantity: { decrement: part.quantity } } : {}),
  } });
}

// The caller holds the aggregate Inventory write lock in a serializable transaction.
// Named FEFO never silently substitutes untracked stock or stock in a system bin.
export async function reserveNamed(tx: Tx, organizationId: string, warehouseId: string, item: Item,
  quantity: Decimal, locationId?: string, lotId?: string): Promise<LotTrace[]> {
  if (lotId !== undefined) await requireStockLot(tx, organizationId, item.productId, lotId, true);
  if (locationId !== undefined) {
    const location = await tx.warehouseLocation.findFirst({ where: { id: locationId, warehouseId, isActive: true } });
    if (!location) throw new NotFoundException('Location not found in this warehouse');
    if (location.kind !== WarehouseLocationKind.STORAGE || location.code === UNALLOCATED_CODE) {
      throw new BadRequestException('Named reservations require a physical storage location');
    }
  }
  const day = today();
  const rows = await tx.lotInventory.findMany({ where: {
    warehouseId, productId: item.productId, quantity: { gt: 0 },
    ...(locationId === undefined ? {} : { locationId }), ...(lotId === undefined ? {} : { lotId }),
    lot: { organizationId, recalledAt: null, OR: [{ expiryDate: null }, { expiryDate: { gte: day } }] },
    inventory: { location: { isActive: true, kind: WarehouseLocationKind.STORAGE, code: { not: UNALLOCATED_CODE } } },
  }, include: { lot: true } });
  rows.sort((a,b) => fefoCompare(a.lot,b.lot) || a.locationId.localeCompare(b.locationId));
  // FEFO still sorts by expiration, but quantity-only orders may reserve
  // only the non-serialized remainder of each named lot.
  const groupedSerials = await tx.productSerial.groupBy({
    by: ['locationId', 'lotId'],
    where: { warehouseId, productId: item.productId, lotId: { not: null }, status: { not: 'RESERVED' } },
    _count: { _all: true },
  });
  const serializedByLotLocation = new Map(groupedSerials.map(row =>
    [row.locationId + ':' + row.lotId, row._count._all] as const));
  let remaining = quantity;
  const result: LotTrace[] = [];
  for (const row of rows) {
    if (remaining.isZero()) break;
    const serialized = serializedByLotLocation.get(row.locationId + ':' + row.lotId) ?? 0;
    const take = min(remaining, row.quantity.minus(row.reservedQuantity).minus(serialized));
    if (take.lte(0)) continue;
    await tx.locationInventory.update({ where: stockKey(warehouseId, row.locationId, item.productId), data: { reservedQuantity: { increment: take } } });
    await tx.lotInventory.update({ where: lotKey(warehouseId, row.locationId, item.productId, row.lotId), data: { reservedQuantity: { increment: take } } });
    await addAllocation(tx, warehouseId, item, row.locationId, take);
    await addNamed(tx, warehouseId, item, row.locationId, { lotId: row.lotId, quantity: take });
    result.push({ lotId: row.lotId, locationId: row.locationId, quantity: take.toString() });
    remaining = remaining.minus(take);
  }
  if (!remaining.isZero()) throw new ConflictException('Insufficient usable named lot stock');
  return result;
}

// Choose only this order item's own usable named reservations, then its untracked remainder.
// An explicit lot never substitutes another lot or untracked stock.
async function selectReservedParts(tx: Tx, item: Item, locationId: string, total: Decimal, requested: Decimal, lotId?: string) {
  const rows = await tx.salesLotAllocation.findMany({ where: { salesOrderItemId: item.id, locationId },
    include: { lotInventory: { include: { lot: true } } } });
  const named = rows.reduce((sum,row) => sum.plus(row.quantity), zero());
  if (named.gt(total)) throw new ConflictException('Named reservation state is inconsistent');
  const day = today();
  rows.sort((a,b) => fefoCompare(a.lotInventory.lot,b.lotInventory.lot));
  const parts: LotPart[] = [];
  let remaining = requested;
  for (const row of rows) {
    if (remaining.isZero()) break;
    if ((lotId !== undefined && row.lotId !== lotId) || !usable(row.lotInventory.lot, day)) continue;
    const take = min(remaining, row.quantity);
    parts.push({ lotId: row.lotId, quantity: take });
    remaining = remaining.minus(take);
  }
  if (lotId === undefined) remaining = remaining.minus(min(remaining, total.minus(named)));
  return { parts, taken: requested.minus(remaining) };
}

export async function reservePhysical(tx: Tx, warehouseId: string, item: Item, locationId: string, quantity: Decimal) {
  const location = await tx.warehouseLocation.findFirst({ where: { id: locationId, warehouseId, isActive: true } });
  if (!location) throw new NotFoundException('Location not found in this warehouse');
  if (location.kind !== WarehouseLocationKind.STORAGE || location.code === UNALLOCATED_CODE) {
    throw new BadRequestException('Physical reservations require a storage location');
  }
  const key = stockKey(warehouseId, locationId, item.productId);
  const row = await tx.locationInventory.findUnique({ where: key });
  if (!row || row.quantity.minus(row.reservedQuantity).lt(quantity)) {
    throw new ConflictException('Insufficient available stock in this location');
  }
  await assertUntrackedLocationAvailable(tx, warehouseId, locationId, item.productId, quantity);
  await tx.locationInventory.update({ where: key, data: { reservedQuantity: { increment: quantity } } });
  await addAllocation(tx, warehouseId, item, locationId, quantity);
}

export async function moveAllocation(
  tx: Tx, warehouseId: string, item: Item, fromLocationId: string, toLocationId: string,
  quantity: Decimal, stage: 'pick' | 'pack' | 'stage', lotId?: string,
) {
  if (fromLocationId === toLocationId) throw new BadRequestException('Locations must differ');
  const kinds = {
    pick: [WarehouseLocationKind.STORAGE, WarehouseLocationKind.PICKING],
    pack: [WarehouseLocationKind.PICKING, WarehouseLocationKind.PACKING],
    stage: [WarehouseLocationKind.PACKING, WarehouseLocationKind.SHIPPING],
  } as const;
  const [fromKind, toKind] = kinds[stage];
  const locations = await tx.warehouseLocation.findMany({
    where: { warehouseId, isActive: true, id: { in: [fromLocationId, toLocationId] } },
  });
  const from = locations.find(row => row.id === fromLocationId);
  const to = locations.find(row => row.id === toLocationId);
  if (!from || !to) throw new NotFoundException('Location not found in this warehouse');
  if (from.code === UNALLOCATED_CODE || to.code === UNALLOCATED_CODE || from.kind !== fromKind || to.kind !== toKind) {
    throw new BadRequestException('Invalid locations for this operation');
  }
  const allocation = await tx.salesLocationAllocation.findUnique({ where: allocationKey(item.id, fromLocationId) });
  if (!allocation || allocation.quantity.lt(quantity)) throw new ConflictException('Insufficient allocation for this order item');
  const sourceKey = stockKey(warehouseId, fromLocationId, item.productId);
  const source = await tx.locationInventory.findUnique({ where: sourceKey });
  if (!source || source.quantity.lt(quantity) || source.reservedQuantity.lt(quantity)) {
    throw new ConflictException('Location reservation state is inconsistent');
  }
  const selected = await selectReservedParts(tx, item, fromLocationId, allocation.quantity, quantity, lotId);
  if (!selected.taken.eq(quantity)) throw new ConflictException('Insufficient usable reservation in this location');
  for (const part of selected.parts) await subtractNamed(tx, warehouseId, item, fromLocationId, part, true);
  await subtractAllocation(tx, item, fromLocationId, quantity, allocation.quantity);
  await tx.locationInventory.update({ where: sourceKey, data: {
    quantity: { decrement: quantity }, reservedQuantity: { decrement: quantity },
  } });
  await tx.locationInventory.upsert({
    where: stockKey(warehouseId, toLocationId, item.productId),
    create: { warehouseId, productId: item.productId, locationId: toLocationId, quantity, reservedQuantity: quantity },
    update: { quantity: { increment: quantity }, reservedQuantity: { increment: quantity } },
  });
  await addAllocation(tx, warehouseId, item, toLocationId, quantity);
  for (const part of selected.parts) {
    await tx.lotInventory.upsert({ where: lotKey(warehouseId, toLocationId, item.productId, part.lotId),
      create: { warehouseId, locationId: toLocationId, productId: item.productId, lotId: part.lotId, quantity: part.quantity, reservedQuantity: part.quantity },
      update: { quantity: { increment: part.quantity }, reservedQuantity: { increment: part.quantity } } });
    await addNamed(tx, warehouseId, item, toLocationId, part);
  }
  return { salesOrderItemId: item.id, fromLocationId, toLocationId, quantity: quantity.toString(),
    ...(selected.parts.length ? { lots: selected.parts.map(part => ({ lotId: part.lotId, quantity: part.quantity.toString() })) } : {}) };
}

export async function releasePhysical(tx: Tx, warehouseId: string, item: Item) {
  const rows = await tx.salesLocationAllocation.findMany({ where: { salesOrderItemId: item.id } });
  const total = rows.reduce((sum, row) => sum.plus(row.quantity), new Prisma.Decimal(0));
  if (total.gt(item.reservedQuantity)) throw new ConflictException('Order reservation state is inconsistent');
  const released: LotTrace[] = [];
  for (const row of rows) {
    const named = await tx.salesLotAllocation.findMany({ where: { salesOrderItemId: item.id, locationId: row.locationId } });
    for (const part of named) {
      await subtractNamed(tx, warehouseId, item, row.locationId, part, false);
      released.push({ lotId: part.lotId, locationId: row.locationId, quantity: part.quantity.toString() });
    }
    const key = stockKey(warehouseId, row.locationId, item.productId);
    const stock = await tx.locationInventory.findUnique({ where: key });
    if (!stock || stock.reservedQuantity.lt(row.quantity)) throw new ConflictException('Location reservation state is inconsistent');
    await tx.salesLocationAllocation.delete({ where: allocationKey(item.id, row.locationId) });
    await tx.locationInventory.update({ where: key, data: { reservedQuantity: { decrement: row.quantity } } });
  }
  return released;
}

export async function consumeShipping(tx: Tx, warehouseId: string, item: Item, quantity: Decimal, lotId?: string) {
  const rows = await tx.salesLocationAllocation.findMany({
    where: { salesOrderItemId: item.id, inventory: { location: { kind: WarehouseLocationKind.SHIPPING, isActive: true } } },
    orderBy: { locationId: 'asc' },
  });
  const available = rows.reduce((sum, row) => sum.plus(row.quantity), new Prisma.Decimal(0));
  if (available.lt(quantity)) throw new ConflictException('Insufficient reserved stock staged for shipping');
  let remaining = quantity;
  const shipped: LotTrace[] = [];
  for (const row of rows) {
    if (remaining.isZero()) break;
    const selected = await selectReservedParts(tx, item, row.locationId, row.quantity, min(row.quantity, remaining), lotId);
    const take = selected.taken;
    if (take.isZero()) continue;
    const key = stockKey(warehouseId, row.locationId, item.productId);
    const stock = await tx.locationInventory.findUnique({ where: key });
    if (!stock || stock.quantity.lt(take) || stock.reservedQuantity.lt(take)) {
      throw new ConflictException('Location reservation state is inconsistent');
    }
    for (const part of selected.parts) {
      await subtractNamed(tx, warehouseId, item, row.locationId, part, true);
      shipped.push({ lotId: part.lotId, locationId: row.locationId, quantity: part.quantity.toString() });
    }
    await subtractAllocation(tx, item, row.locationId, take, row.quantity);
    await tx.locationInventory.update({ where: key, data: {
      quantity: { decrement: take }, reservedQuantity: { decrement: take },
    } });
    remaining = remaining.minus(take);
  }
  if (!remaining.isZero()) throw new ConflictException('Insufficient usable stock staged for shipping');
  return shipped;
}

type SerialContext = { organizationId: string; userId: string; orderId: string; fulfillmentId?: string };
type SerialRow = { id: string; serialNumber: string; productId: string; lotId: string | null; locationId: string | null };

async function serialAudit(tx: Tx, ctx: SerialContext, item: Item, rows: SerialRow[],
  action: 'reserved' | 'moved' | 'shipped' | 'released', extra: Prisma.InputJsonObject = {}) {
  const actions = {
    reserved: AUDIT_ACTION.PRODUCT_SERIAL_RESERVED,
    moved: AUDIT_ACTION.PRODUCT_SERIAL_RESERVATION_MOVED,
    shipped: AUDIT_ACTION.PRODUCT_SERIAL_SHIPPED,
    released: AUDIT_ACTION.PRODUCT_SERIAL_RELEASED,
  };
  if (!rows.length) return;
  await tx.auditLog.createMany({ data: rows.map(row => createAuditLogData({
    organizationId: ctx.organizationId, actorUserId: ctx.userId,
    action: actions[action], entityType: AUDIT_ENTITY_TYPE.PRODUCT_SERIAL, entityId: row.id,
    metadata: { salesOrderId: ctx.orderId, salesOrderItemId: item.id, productId: row.productId,
      serialNumber: row.serialNumber, lotId: row.lotId, fromLocationId: row.locationId, ...extra },
  })) });
}

function serialQuantity(numbers: string[], quantity: Decimal) {
  if (!numbers.length || numbers.length > 100 || new Set(numbers).size !== numbers.length ||
      numbers.some(n => !n || n !== n.trim() || n.length > 128 || Array.from(n).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) ||
      !quantity.eq(numbers.length)) throw new BadRequestException('Serial numbers must be unique, trimmed and match quantity');
}

async function usableSerialLot(tx: Tx, organizationId: string, productId: string, lotId: string | null) {
  if (lotId === null) return;
  await requireStockLot(tx, organizationId, productId, lotId, true);
}

export async function reserveSerials(tx: Tx, ctx: SerialContext, warehouseId: string, item: Item,
  locationId: string | undefined, lotId: string | undefined, numbers: string[], quantity: Decimal) {
  serialQuantity(numbers, quantity);
  if (!locationId) throw new BadRequestException('Serial reservations require a storage location');
  const location = await tx.warehouseLocation.findFirst({ where: {
    id: locationId, warehouseId, isActive: true, kind: WarehouseLocationKind.STORAGE,
    code: { not: UNALLOCATED_CODE }, warehouse: { organizationId: ctx.organizationId, isActive: true },
  } });
  if (!location) throw new NotFoundException('Storage location not found');
  await usableSerialLot(tx, ctx.organizationId, item.productId, lotId ?? null);
  const rows = await tx.productSerial.findMany({ where: {
    organizationId: ctx.organizationId, warehouseId, locationId, productId: item.productId,
    lotId: lotId ?? null, status: 'AVAILABLE', salesOrderItemId: null, serialNumber: { in: numbers },
  } });
  if (rows.length !== numbers.length) throw new ConflictException('Serials unavailable in this stock');
  const key = stockKey(warehouseId, locationId, item.productId);
  const stock = await tx.locationInventory.findUnique({ where: key });
  if (!stock || stock.quantity.minus(stock.reservedQuantity).lt(quantity)) throw new ConflictException('Insufficient location stock');
  if (lotId) {
    const lot = await tx.lotInventory.findUnique({ where: lotKey(warehouseId, locationId, item.productId, lotId) });
    if (!lot || lot.quantity.minus(lot.reservedQuantity).lt(quantity)) throw new ConflictException('Insufficient lot stock');
    await tx.lotInventory.update({ where: lotKey(warehouseId, locationId, item.productId, lotId),
      data: { reservedQuantity: { increment: quantity } } });
  }
  await tx.locationInventory.update({ where: key, data: { reservedQuantity: { increment: quantity } } });
  await addAllocation(tx, warehouseId, item, locationId, quantity);
  if (lotId) await addNamed(tx, warehouseId, item, locationId, { lotId, quantity });
  const changed = await tx.productSerial.updateMany({ where: {
    id: { in: rows.map(r => r.id) }, status: 'AVAILABLE', salesOrderItemId: null,
  }, data: { status: 'RESERVED', salesOrderItemId: item.id } });
  if (changed.count !== rows.length) throw new ConflictException('Serial changed concurrently');
  await serialAudit(tx, ctx, item, rows, 'reserved', { locationId });
}

async function reservedSerials(tx: Tx, ctx: SerialContext, warehouseId: string, item: Item,
  locationId: string | undefined, lotId: string | undefined, numbers: string[], quantity: Decimal) {
  serialQuantity(numbers, quantity);
  const rows = await tx.productSerial.findMany({ where: {
    organizationId: ctx.organizationId, warehouseId, productId: item.productId, salesOrderItemId: item.id,
    status: 'RESERVED', lotId: lotId ?? null, serialNumber: { in: numbers },
    ...(locationId ? { locationId } : {}),
  } });
  if (rows.length !== numbers.length || !rows[0].locationId || rows.some(r => r.locationId !== rows[0].locationId)) {
    throw new ConflictException('Serials are not reserved together for this order and lot');
  }
  await usableSerialLot(tx, ctx.organizationId, item.productId, lotId ?? null);
  return rows;
}

export async function guardSerialAllocation(tx: Tx, item: Item, locationId?: string, shipping = false) {
  const row = await tx.productSerial.findFirst({ where: {
    salesOrderItemId: item.id, status: 'RESERVED',
    ...(locationId ? { locationId } : {}),
    ...(shipping ? { locationInventory: { location: { kind: WarehouseLocationKind.SHIPPING } } } : {}),
  } });
  if (row) throw new ConflictException('Specify serialNumbers for serialized reservations');
}

export async function moveSerials(tx: Tx, ctx: SerialContext, warehouseId: string, item: Item,
  fromId: string, toId: string, quantity: Decimal, stage: 'pick' | 'pack' | 'stage',
  lotId: string | undefined, numbers: string[]) {
  const rows = await reservedSerials(tx, ctx, warehouseId, item, fromId, lotId, numbers, quantity);
  const kinds = { pick: [WarehouseLocationKind.STORAGE, WarehouseLocationKind.PICKING],
    pack: [WarehouseLocationKind.PICKING, WarehouseLocationKind.PACKING],
    stage: [WarehouseLocationKind.PACKING, WarehouseLocationKind.SHIPPING] };
  const locs = await tx.warehouseLocation.findMany({ where: {
    warehouseId, isActive: true, id: { in: [fromId, toId] }, code: { not: UNALLOCATED_CODE },
  } });
  if (fromId === toId || locs.find(l => l.id === fromId)?.kind !== kinds[stage][0] ||
      locs.find(l => l.id === toId)?.kind !== kinds[stage][1]) throw new BadRequestException('Invalid locations for serial movement');
  const allocation = await tx.salesLocationAllocation.findUnique({ where: allocationKey(item.id, fromId) });
  const stock = await tx.locationInventory.findUnique({ where: stockKey(warehouseId, fromId, item.productId) });
  if (!allocation || allocation.quantity.lt(quantity) || !stock || stock.quantity.lt(quantity) ||
      stock.reservedQuantity.lt(quantity)) throw new ConflictException('Reservation state inconsistent');
  if (lotId) await subtractNamed(tx, warehouseId, item, fromId, { lotId, quantity }, true);
  await subtractAllocation(tx, item, fromId, quantity, allocation.quantity);
  await tx.locationInventory.update({ where: stockKey(warehouseId, fromId, item.productId),
    data: { quantity: { decrement: quantity }, reservedQuantity: { decrement: quantity } } });
  await tx.locationInventory.upsert({ where: stockKey(warehouseId, toId, item.productId),
    create: { warehouseId, locationId: toId, productId: item.productId, quantity, reservedQuantity: quantity },
    update: { quantity: { increment: quantity }, reservedQuantity: { increment: quantity } } });
  await addAllocation(tx, warehouseId, item, toId, quantity);
  if (lotId) {
    await tx.lotInventory.upsert({ where: lotKey(warehouseId, toId, item.productId, lotId),
      create: { warehouseId, locationId: toId, productId: item.productId, lotId, quantity, reservedQuantity: quantity },
      update: { quantity: { increment: quantity }, reservedQuantity: { increment: quantity } } });
    await addNamed(tx, warehouseId, item, toId, { lotId, quantity });
  }
  const changed = await tx.productSerial.updateMany({ where: { id: { in: rows.map(r => r.id) },
    salesOrderItemId: item.id, locationId: fromId, status: 'RESERVED' }, data: { locationId: toId } });
  if (changed.count !== rows.length) throw new ConflictException('Serial changed concurrently');
  await serialAudit(tx, ctx, item, rows, 'moved', { toLocationId: toId, stage });
  return { salesOrderItemId: item.id, fromLocationId: fromId, toLocationId: toId, quantity: quantity.toString(),
    ...(lotId ? { lots: [{ lotId, quantity: quantity.toString() }] } : {}) };
}

export async function shipSerials(tx: Tx, ctx: SerialContext, warehouseId: string, item: Item,
  quantity: Decimal, lotId: string | undefined, numbers: string[]) {
  const rows = await reservedSerials(tx, ctx, warehouseId, item, undefined, lotId, numbers, quantity);
  const locationId = rows[0].locationId!;
  const location = await tx.warehouseLocation.findFirst({ where: { id: locationId, warehouseId,
    isActive: true, kind: WarehouseLocationKind.SHIPPING } });
  if (!location) throw new ConflictException('Serials must be staged for shipping');
  const allocation = await tx.salesLocationAllocation.findUnique({ where: allocationKey(item.id, locationId) });
  const stock = await tx.locationInventory.findUnique({ where: stockKey(warehouseId, locationId, item.productId) });
  if (!allocation || allocation.quantity.lt(quantity) || !stock || stock.quantity.lt(quantity) ||
      stock.reservedQuantity.lt(quantity)) throw new ConflictException('Reservation state inconsistent');
  if (lotId) await subtractNamed(tx, warehouseId, item, locationId, { lotId, quantity }, true);
  await subtractAllocation(tx, item, locationId, quantity, allocation.quantity);
  await tx.locationInventory.update({ where: stockKey(warehouseId, locationId, item.productId),
    data: { quantity: { decrement: quantity }, reservedQuantity: { decrement: quantity } } });
  const changed = await tx.productSerial.updateMany({ where: { id: { in: rows.map(r => r.id) },
    salesOrderItemId: item.id, status: 'RESERVED' },
    data: { status: 'SHIPPED', warehouseId: null, locationId: null, salesOrderItemId: null } });
  if (changed.count !== rows.length) throw new ConflictException('Serial changed concurrently');
  await serialAudit(tx, ctx, item, rows, 'shipped', { warehouseId, ...(ctx.fulfillmentId ? { fulfillmentId: ctx.fulfillmentId } : {}) });
  return lotId ? [{ lotId, locationId, quantity: quantity.toString() }] : [];
}

export async function releaseSerials(tx: Tx, ctx: SerialContext, item: Item) {
  const rows = await tx.productSerial.findMany({ where: { organizationId: ctx.organizationId,
    productId: item.productId, salesOrderItemId: item.id, status: 'RESERVED' } });
  if (!rows.length) return;
  const changed = await tx.productSerial.updateMany({ where: { id: { in: rows.map(r => r.id) },
    salesOrderItemId: item.id, status: 'RESERVED' }, data: { status: 'AVAILABLE', salesOrderItemId: null } });
  if (changed.count !== rows.length) throw new ConflictException('Serial changed concurrently');
  await serialAudit(tx, ctx, item, rows, 'released');
}
