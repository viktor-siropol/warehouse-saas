import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import { CreateProductLotDto, RecallProductLotDto } from './dto/lot.dto.js';
import { parseExpiryDate } from './lot-stock.js';
import { readLotTrace } from './lot-trace.js';

function serializeLot(row: {
  id: string; organizationId: string; productId: string; code: string;
  expiryDate: Date | null; recalledAt: Date | null; createdAt: Date; updatedAt: Date;
}) {
  return { ...row, expiryDate: row.expiryDate?.toISOString().slice(0, 10) ?? null,
    recalledAt: row.recalledAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString() };
}

@Injectable()
export class ProductLotsService {
  constructor(private readonly prisma: PrismaService) {}

  private async requireProduct(tx: Prisma.TransactionClient, organizationId: string, productId: string, active: boolean) {
    const product = await tx.product.findFirst({ where: { id: productId, organizationId,
      ...(active ? { isActive: true } : {}) }, select: { id: true } });
    if (!product) throw new NotFoundException('Product not found in this organization');
  }

  async findAll(organizationId: string, productId: string) {
    await this.requireProduct(this.prisma, organizationId, productId, false);
    const rows = await this.prisma.productLot.findMany({ where: { organizationId, productId },
      orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { code: 'asc' }] });
    return rows.map(serializeLot);
  }

  async create(organizationId: string, productId: string, userId: string, dto: CreateProductLotDto) {
    const expiryDate = parseExpiryDate(dto.expiryDate);
    try {
      return await this.prisma.$transaction(async tx => {
        await this.requireProduct(tx, organizationId, productId, true);
        const lot = await tx.productLot.create({ data: {
          organizationId, productId, code: dto.code.trim(), expiryDate,
        } });
        await tx.auditLog.create({ data: createAuditLogData({
          organizationId, actorUserId: userId, action: AUDIT_ACTION.PRODUCT_LOT_CREATED,
          entityType: AUDIT_ENTITY_TYPE.PRODUCT_LOT, entityId: lot.id,
          metadata: { productId, code: lot.code, expiryDate: dto.expiryDate ?? null },
        }) });
        return serializeLot(lot);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Lot code already exists for this product');
      }
      throw error;
    }
  }

  async findInventory(organizationId: string, productId: string, lotId: string, tx: Prisma.TransactionClient = this.prisma) {
    const lot = await tx.productLot.findFirst({ where: { id: lotId, organizationId, productId }, select: { id: true } });
    if (!lot) throw new NotFoundException('Lot not found for this product in this organization');
    const rows = await tx.lotInventory.findMany({
      where: { productId, lotId, inventory: { location: { warehouse: { organizationId } } } },
      include: { inventory: { include: { location: { include: { warehouse: true } } } } },
      orderBy: [{ warehouseId: 'asc' }, { locationId: 'asc' }],
    });
    return rows.map(row => ({ warehouseId: row.warehouseId, locationId: row.locationId,
      productId: row.productId, lotId: row.lotId, warehouseCode: row.inventory.location.warehouse.code,
      locationCode: row.inventory.location.code, quantity: row.quantity.toString(),
      reservedQuantity: row.reservedQuantity.toString(), availableQuantity: row.quantity.minus(row.reservedQuantity).toString(),
      updatedAt: row.updatedAt.toISOString() }));
  }

  async recall(organizationId: string, productId: string, lotId: string, userId: string, dto: RecallProductLotDto) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(async tx => {
          const lot = await tx.productLot.findFirst({ where: { id: lotId, organizationId, productId } });
          if (!lot) throw new NotFoundException('Lot not found for this product in this organization');
          if (lot.recalledAt) return serializeLot(lot);
          // Read stock and allocations in the same serializable transaction as the recall.
          // Concurrent usable-lot writers read this lot and update these stock rows.
          const stock = await tx.lotInventory.aggregate({ where: { productId, lotId },
            _sum: { quantity: true, reservedQuantity: true } });
          const affected = await tx.salesLotAllocation.count({ where: { productId, lotId } });
          const updated = await tx.productLot.update({ where: { id: lot.id }, data: { recalledAt: new Date() } });
          await tx.auditLog.create({ data: createAuditLogData({
            organizationId, actorUserId: userId, action: AUDIT_ACTION.PRODUCT_LOT_RECALLED,
            entityType: AUDIT_ENTITY_TYPE.PRODUCT_LOT, entityId: lotId,
            metadata: { productId, reason: dto.reason.trim(), quantity: (stock._sum.quantity ?? new Prisma.Decimal(0)).toString(),
              reservedQuantity: (stock._sum.reservedQuantity ?? new Prisma.Decimal(0)).toString(), affectedAllocations: affected },
          }) });
          return serializeLot(updated);
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 10_000 });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') throw error;
        if (attempt === 2) throw new ConflictException('Concurrent lot operation; retry recall');
      }
    }
    throw new ConflictException('Concurrent lot operation; retry recall');
  }

  async trace(organizationId: string, productId: string, lotId: string) {
    return this.prisma.$transaction(async tx => {
      const lot = await tx.productLot.findFirst({ where: { id: lotId, organizationId, productId } });
      if (!lot) throw new NotFoundException('Lot not found for this product in this organization');
      const inventory = await this.findInventory(organizationId, productId, lotId, tx);
      const { allocations, events } = await readLotTrace(tx, organizationId, productId, lotId);
      const quantity = inventory.reduce((sum, row) => sum.plus(row.quantity), new Prisma.Decimal(0));
      const reservedQuantity = inventory.reduce((sum, row) => sum.plus(row.reservedQuantity), new Prisma.Decimal(0));
      const expired = lot.expiryDate !== null && lot.expiryDate.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10);
      return { lot: serializeLot(lot), inventory, allocations, events,
        quantity: quantity.toString(), reservedQuantity: reservedQuantity.toString(),
        usableQuantity: lot.recalledAt || expired ? '0' : quantity.minus(reservedQuantity).toString(), expired };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5_000, timeout: 10_000 });
  }
}
