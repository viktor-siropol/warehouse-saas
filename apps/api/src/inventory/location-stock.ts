import { selectSerialStock, changeSerialStock } from '../product-serials/serial-stock.js';
import { assertUntrackedLocationAvailable, creditLot, debitLot, requireStockLot } from '../product-lots/lot-stock.js';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, WarehouseLocationKind } from '../generated/prisma/client.js';

export const UNALLOCATED_CODE = '__SYSTEM_UNALLOCATED__';

export async function assertUnallocatedAvailable(
  tx: Prisma.TransactionClient, warehouseId: string, productId: string, quantity: Prisma.Decimal,
) {
  const row = await tx.locationInventory.findFirst({
    where: { warehouseId, productId, location: { code: UNALLOCATED_CODE, isActive: true } },
    select: { locationId: true, quantity: true, reservedQuantity: true },
  });
  if (!row || row.quantity.minus(row.reservedQuantity).lt(quantity)) {
    throw new ConflictException('Insufficient unallocated stock; allocated stock requires a location-aware operation');
  }
  await assertUntrackedLocationAvailable(tx, warehouseId, row.locationId, productId, quantity);
}

// A transfer changes location balances only. The aggregate row is touched to
// serialize all stock writers for this warehouse/product, including legacy ones.
export async function transferAvailableLocationStock(
  tx: Prisma.TransactionClient,
  organizationId: string,
  warehouseId: string,
  productId: string,
  fromLocationId: string,
  toLocationId: string,
  quantity: Prisma.Decimal,
  mode: 'putaway' | 'receiving',
  lotId?: string,
  serialContext?: { serialNumbers: string[]; userId: string; operationId: string },
) {
  if (fromLocationId === toLocationId) throw new BadRequestException('Source and destination locations must be different');
  if (!quantity.isFinite() || quantity.lte(0) || quantity.decimalPlaces() > 3) {
    throw new BadRequestException('quantity must be positive with at most three decimal places');
  }
  const locations = await tx.warehouseLocation.findMany({
    where: { warehouseId, id: { in: [fromLocationId, toLocationId] }, isActive: true,
      warehouse: { organizationId, isActive: true } },
  });
  const from = locations.find(location => location.id === fromLocationId);
  const to = locations.find(location => location.id === toLocationId);
  if (!from || !to) throw new NotFoundException('One or both locations were not found in this active warehouse');

  if (mode === 'receiving') {
    if (from.code !== UNALLOCATED_CODE || to.kind !== WarehouseLocationKind.RECEIVING) {
      throw new BadRequestException('Receipt destination must be a receiving location');
    }
  } else if (
    ![WarehouseLocationKind.RECEIVING, WarehouseLocationKind.STORAGE, WarehouseLocationKind.PICKING, WarehouseLocationKind.PACKING, WarehouseLocationKind.SHIPPING].some(kind => kind === from.kind) ||
    to.kind !== WarehouseLocationKind.STORAGE
  ) {
    throw new BadRequestException('Putaway requires a storage destination and an eligible source');
  }

  const product = await tx.product.findFirst({
    where: { id: productId, organizationId, isActive: true }, select: { id: true },
  });
  if (!product) throw new NotFoundException('Product not found in this organization');

  if (mode === 'putaway') {
    const locked = await tx.inventory.updateMany({
      where: { warehouseId, productId }, data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) throw new ConflictException('Insufficient available stock in source location');
  }
  // Receiving already holds the aggregate row write lock in the same transaction.
  const source = await tx.locationInventory.findUnique({
    where: { warehouseId_locationId_productId: { warehouseId, locationId: fromLocationId, productId } },
  });
  if (!source || source.quantity.minus(source.reservedQuantity).lt(quantity)) {
    throw new ConflictException('Insufficient available stock in source location');
  }
  if (serialContext && mode !== 'putaway') throw new BadRequestException('Serial transfers require putaway mode');
  const selected = serialContext ? await selectSerialStock(tx, {
    organizationId, warehouseId, productId, locationId: fromLocationId, lotId, serialNumbers: serialContext.serialNumbers,
  }) : [];
  const selectedIds = selected.map(row => row.id);
  if (lotId === undefined) {
    await assertUntrackedLocationAvailable(tx, warehouseId, fromLocationId, productId, quantity, selectedIds);
  } else {
    if (mode !== 'putaway') throw new BadRequestException('Lot transfer requires putaway mode');
    await requireStockLot(tx, organizationId, productId, lotId, false);
    await debitLot(tx, warehouseId, fromLocationId, productId, lotId, quantity, selectedIds);
  }
  const sourceAfter = await tx.locationInventory.update({
    where: { warehouseId_locationId_productId: { warehouseId, locationId: fromLocationId, productId } },
    data: { quantity: { decrement: quantity } },
  });
  const destinationAfter = await tx.locationInventory.upsert({
    where: { warehouseId_locationId_productId: { warehouseId, locationId: toLocationId, productId } },
    create: { warehouseId, locationId: toLocationId, productId, quantity },
    update: { quantity: { increment: quantity } },
  });
  if (lotId !== undefined) {
    await creditLot(tx, warehouseId, toLocationId, productId, lotId, quantity);
  }
  if (serialContext) await changeSerialStock(tx, selected, {
    organizationId, userId: serialContext.userId, operationId: serialContext.operationId,
    action: 'PRODUCT_SERIAL_LOCATION_TRANSFERRED', status: 'AVAILABLE',
    warehouseId, locationId: toLocationId,
  });
  const serialize = (row: typeof sourceAfter) => ({
    warehouseId: row.warehouseId, locationId: row.locationId, productId: row.productId,
    quantity: row.quantity.toString(), reservedQuantity: row.reservedQuantity.toString(),
    availableQuantity: row.quantity.minus(row.reservedQuantity).toString(),
    updatedAt: row.updatedAt.toISOString(),
  });
  return { from: serialize(sourceAfter), to: serialize(destinationAfter) };
}
