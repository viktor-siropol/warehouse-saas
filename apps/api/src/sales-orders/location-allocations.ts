import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, WarehouseLocationKind } from '../generated/prisma/client.js';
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
  await tx.locationInventory.update({ where: key, data: { reservedQuantity: { increment: quantity } } });
  await addAllocation(tx, warehouseId, item, locationId, quantity);
}

export async function moveAllocation(
  tx: Tx, warehouseId: string, item: Item, fromLocationId: string, toLocationId: string,
  quantity: Decimal, stage: 'pick' | 'pack' | 'stage',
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
  return { salesOrderItemId: item.id, fromLocationId, toLocationId, quantity: quantity.toString() };
}

export async function releasePhysical(tx: Tx, warehouseId: string, item: Item) {
  const rows = await tx.salesLocationAllocation.findMany({ where: { salesOrderItemId: item.id } });
  const total = rows.reduce((sum, row) => sum.plus(row.quantity), new Prisma.Decimal(0));
  if (total.gt(item.reservedQuantity)) throw new ConflictException('Order reservation state is inconsistent');
  for (const row of rows) {
    const key = stockKey(warehouseId, row.locationId, item.productId);
    const stock = await tx.locationInventory.findUnique({ where: key });
    if (!stock || stock.reservedQuantity.lt(row.quantity)) throw new ConflictException('Location reservation state is inconsistent');
    await tx.salesLocationAllocation.delete({ where: allocationKey(item.id, row.locationId) });
    await tx.locationInventory.update({ where: key, data: { reservedQuantity: { decrement: row.quantity } } });
  }
}

export async function consumeShipping(tx: Tx, warehouseId: string, item: Item, quantity: Decimal) {
  const rows = await tx.salesLocationAllocation.findMany({
    where: { salesOrderItemId: item.id, inventory: { location: { kind: WarehouseLocationKind.SHIPPING, isActive: true } } },
    orderBy: { locationId: 'asc' },
  });
  const available = rows.reduce((sum, row) => sum.plus(row.quantity), new Prisma.Decimal(0));
  if (available.lt(quantity)) throw new ConflictException('Insufficient reserved stock staged for shipping');
  let remaining = quantity;
  for (const row of rows) {
    if (remaining.isZero()) break;
    const take = row.quantity.lt(remaining) ? row.quantity : remaining;
    const key = stockKey(warehouseId, row.locationId, item.productId);
    const stock = await tx.locationInventory.findUnique({ where: key });
    if (!stock || stock.quantity.lt(take) || stock.reservedQuantity.lt(take)) {
      throw new ConflictException('Location reservation state is inconsistent');
    }
    await subtractAllocation(tx, item, row.locationId, take, row.quantity);
    await tx.locationInventory.update({ where: key, data: {
      quantity: { decrement: take }, reservedQuantity: { decrement: take },
    } });
    remaining = remaining.minus(take);
  }
}
