import { parseReceiptSerialNumbers } from '../product-serials/serial-receiving.js';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { transferAvailableLocationStock, UNALLOCATED_CODE } from '../inventory/location-stock.js';
import { TransferLocationStockDto } from './dto/location-stock.dto.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import { CreateWarehouseLocationDto, RenameWarehouseLocationDto } from './dto/location.dto.js';

@Injectable()
export class WarehouseLocationsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(organizationId: string, warehouseId: string) {
    await this.requireWarehouse(this.prisma, organizationId, warehouseId, false);
    return this.prisma.warehouseLocation.findMany({
      where: { warehouseId, warehouse: { organizationId } },
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
    });
  }

  async create(organizationId: string, warehouseId: string, userId: string, dto: CreateWarehouseLocationDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.requireWarehouse(tx, organizationId, warehouseId, true);
        const location = await tx.warehouseLocation.create({
          data: { warehouseId, code: dto.code.toUpperCase(), name: dto.name.trim(), kind: dto.kind },
        });
        await tx.auditLog.create({ data: createAuditLogData({
          organizationId, actorUserId: userId,
          action: AUDIT_ACTION.WAREHOUSE_LOCATION_CREATED,
          entityType: AUDIT_ENTITY_TYPE.WAREHOUSE_LOCATION,
          entityId: location.id,
          metadata: { warehouseId, code: location.code, kind: location.kind },
        }) });
        return location;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Location code already exists in this warehouse');
      }
      throw error;
    }
  }

  async rename(organizationId: string, warehouseId: string, locationId: string, userId: string, dto: RenameWarehouseLocationDto) {
    return this.prisma.$transaction(async (tx) => {
      await this.requireWarehouse(tx, organizationId, warehouseId, true);
      const existing = await tx.warehouseLocation.findFirst({
        where: { id: locationId, warehouseId, warehouse: { organizationId } },
        select: { id: true, code: true },
      });
      if (!existing) throw new NotFoundException('Location not found in this warehouse');
      if (existing.code === UNALLOCATED_CODE) throw new ConflictException('System location cannot be renamed');
      const location = await tx.warehouseLocation.update({
        where: { warehouseId_id: { warehouseId, id: locationId } },
        data: { name: dto.name.trim() },
      });
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId: userId,
        action: AUDIT_ACTION.WAREHOUSE_LOCATION_RENAMED,
        entityType: AUDIT_ENTITY_TYPE.WAREHOUSE_LOCATION,
        entityId: location.id, metadata: { warehouseId, name: location.name },
      }) });
      return location;
    });
  }

  async setStatus(organizationId: string, warehouseId: string, locationId: string, userId: string, isActive: boolean) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await this.prisma.$transaction(async tx => {
          await this.requireWarehouse(tx, organizationId, warehouseId, true);
          const existing = await tx.warehouseLocation.findFirst({
            where: { id: locationId, warehouseId, warehouse: { organizationId } },
          });
          if (!existing) throw new NotFoundException('Location not found in this warehouse');
          if (existing.code === UNALLOCATED_CODE) throw new ConflictException('System location status cannot be changed');
          if (existing.isActive === isActive) return existing;
          if (!isActive) {
            const occupied = await tx.locationInventory.findFirst({
              where: { warehouseId, locationId, OR: [{ quantity: { gt: 0 } }, { reservedQuantity: { gt: 0 } }] },
              select: { productId: true },
            });
            if (occupied) throw new ConflictException('Move all stock out before deactivating this location');
          }
          const location = await tx.warehouseLocation.update({
            where: { warehouseId_id: { warehouseId, id: locationId } }, data: { isActive },
          });
          await tx.auditLog.create({ data: createAuditLogData({
            organizationId, actorUserId: userId, action: AUDIT_ACTION.WAREHOUSE_LOCATION_STATUS_CHANGED,
            entityType: AUDIT_ENTITY_TYPE.WAREHOUSE_LOCATION, entityId: locationId,
            metadata: { warehouseId, previousIsActive: existing.isActive, isActive },
          }) });
          return location;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 10_000 });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') throw error;
        if (attempt === 3) throw new ConflictException('Location changed concurrently; retry the operation');
        await new Promise(resolve => setTimeout(resolve, attempt * 25));
      }
    }
    throw new ConflictException('Location status could not be changed');
  }

  async findInventory(organizationId: string, warehouseId: string, locationId: string) {
    await this.requireWarehouse(this.prisma, organizationId, warehouseId, false);
    const location = await this.prisma.warehouseLocation.findFirst({
      where: { warehouseId, id: locationId, warehouse: { organizationId } }, select: { id: true },
    });
    if (!location) throw new NotFoundException('Location not found in this warehouse');
    const rows = await this.prisma.locationInventory.findMany({
      where: { warehouseId, locationId, inventory: { product: { organizationId } } },
      include: { inventory: { select: { product: { select: { sku: true, name: true } } } } },
      orderBy: { productId: 'asc' },
    });
    return rows.map(row => ({
      warehouseId: row.warehouseId, locationId: row.locationId, productId: row.productId,
      sku: row.inventory.product.sku, productName: row.inventory.product.name,
      quantity: row.quantity.toString(), reservedQuantity: row.reservedQuantity.toString(),
      availableQuantity: row.quantity.minus(row.reservedQuantity).toString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async transfer(organizationId: string, warehouseId: string, userId: string, dto: TransferLocationStockDto) {
    const quantity = new Prisma.Decimal(dto.quantity);
    const serialNumbers = parseReceiptSerialNumbers(dto.serialNumbers, quantity);
    const operationId = randomUUID();
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await this.prisma.$transaction(async tx => {
          const result = await transferAvailableLocationStock(
            tx, organizationId, warehouseId, dto.productId, dto.fromLocationId, dto.toLocationId, quantity, 'putaway', dto.lotId,
            serialNumbers === undefined ? undefined : { serialNumbers, userId, operationId },
          );
          await tx.auditLog.create({ data: createAuditLogData({
            organizationId, actorUserId: userId, action: AUDIT_ACTION.LOCATION_STOCK_TRANSFERRED,
            entityType: AUDIT_ENTITY_TYPE.INVENTORY_OPERATION, entityId: operationId,
            metadata: { warehouseId, productId: dto.productId, fromLocationId: dto.fromLocationId,
              toLocationId: dto.toLocationId, quantity: quantity.toString(),
              ...(dto.lotId !== undefined ? { lotId: dto.lotId } : {}),
              ...(serialNumbers === undefined ? {} : { serialCount: serialNumbers.length }) },
          }) });
          return { operationId, ...result };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 10_000 });
      } catch (error) {
        const retryable = error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2034' || error.code === 'P2002');
        if (!retryable) throw error;
        if (attempt === 3) throw new ConflictException('Stock changed concurrently; retry the operation');
        await new Promise(resolve => setTimeout(resolve, attempt * 25));
      }
    }
    throw new ConflictException('Location transfer could not be completed');
  }

  private async requireWarehouse(tx: Prisma.TransactionClient, organizationId: string, warehouseId: string, active: boolean) {
    const warehouse = await tx.warehouse.findFirst({
      where: { id: warehouseId, organizationId, ...(active ? { isActive: true } : {}) },
      select: { id: true },
    });
    if (!warehouse) throw new NotFoundException('Warehouse not found in this organization');
  }
}
