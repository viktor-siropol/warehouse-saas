import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SerialReturnStatus, StockMovementType, WarehouseLocationKind } from '../generated/prisma/client.js';
import type { SerialReturn } from '../generated/prisma/client.js';
import {
  AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData, type AuditAction,
} from '../audit/audit-log.js';
import { UNALLOCATED_CODE } from '../inventory/location-stock.js';
import { creditWarehouseLot } from '../product-lots/lot-stock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthorizeSerialReturnDto, SerialHistoryQueryDto } from './serial-returns.dto.js';

export type SerialReturnScope = { organizationId: string; productId: string; serialId: string };
type ReturnMovement = 'receive' | 'restock' | 'dispose';
const unit = new Prisma.Decimal(1);

function serialize(record: SerialReturn) {
  return {
    ...record,
    createdAt: record.createdAt.toISOString(),
    receivedAt: record.receivedAt?.toISOString() ?? null,
    resolvedAt: record.resolvedAt?.toISOString() ?? null,
  };
}

function traceReferences(metadata: Prisma.JsonValue): Record<string, string> {
  const references: Record<string, string> = {};
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    for (const key of [
      'productId', 'lotId', 'warehouseId', 'locationId', 'fromWarehouseId',
      'toWarehouseId', 'fromLocationId', 'toLocationId', 'operationId',
      'stockMovementId', 'destinationStockMovementId', 'purchaseReceiptId',
      'salesOrderId', 'salesOrderItemId', 'fulfillmentId', 'returnId', 'shipmentEventId', 'stage',
    ]) {
      const value = metadata[key];
      if (typeof value === 'string') references[key] = value;
    }
  }
  return references;
}

@Injectable()
export class SerialReturnsService {
  constructor(private readonly prisma: PrismaService) {}

  async trace(scope: SerialReturnScope, query: SerialHistoryQueryDto) {
    await this.requireSerial(this.prisma, scope);
    const rows = await this.prisma.auditLog.findMany({
      where: this.auditScope(scope),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: query.offset ?? 0,
      take: query.limit ?? 100,
      select: { id: true, action: true, createdAt: true, metadata: true },
    });
    return rows.map(({ metadata, createdAt, ...row }) => ({
      ...row, createdAt: createdAt.toISOString(), references: traceReferences(metadata),
    }));
  }

  async list(scope: SerialReturnScope, query: SerialHistoryQueryDto) {
    await this.requireSerial(this.prisma, scope);
    const records = await this.prisma.serialReturn.findMany({
      where: scope,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: query.offset ?? 0,
      take: query.limit ?? 100,
    });
    return records.map(serialize);
  }

  async authorize(scope: SerialReturnScope, actorUserId: string, dto: AuthorizeSerialReturnDto) {
    const reason = dto.reason.trim();
    if (!reason || reason.includes('\0')) throw new BadRequestException('Enter a return reason');

    return this.transaction(async tx => {
      const serial = await this.requireSerial(tx, scope);
      const existing = await tx.serialReturn.findFirst({ where: { ...scope, shipmentEventId: dto.shipmentEventId } });
      if (existing) {
        if (existing.reason !== reason) throw new ConflictException('This shipment already has a return');
        return serialize(existing);
      }
      if (serial.status !== 'SHIPPED') throw new ConflictException('Only a shipped serial can be returned');

      const shipment = await tx.auditLog.findFirst({
        where: { ...this.auditScope(scope), action: AUDIT_ACTION.PRODUCT_SERIAL_SHIPPED },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (!shipment || shipment.id !== dto.shipmentEventId) {
        throw new ConflictException('Select the latest shipment for this serial');
      }
      const { warehouseId } = traceReferences(shipment.metadata);
      if (!warehouseId) throw new ConflictException('Shipment warehouse is missing');
      const warehouse = await tx.warehouse.findFirst({
        where: { id: warehouseId, organizationId: scope.organizationId, isActive: true },
        select: { id: true },
      });
      if (!warehouse) throw new ConflictException('Shipment warehouse is inactive or missing');

      const record = await tx.serialReturn.create({
        data: { ...scope, reason, shipmentEventId: shipment.id, warehouseId: warehouse.id },
      });
      await this.audit(tx, record, actorUserId, AUDIT_ACTION.PRODUCT_SERIAL_RETURN_AUTHORIZED);
      return serialize(record);
    });
  }

  async transition(scope: SerialReturnScope, returnId: string, actorUserId: string,
    operation: ReturnMovement, locationId?: string) {
    return this.transaction(async tx => {
      const record = await tx.serialReturn.findFirst({ where: { ...scope, id: returnId } });
      if (!record) throw new NotFoundException('Return not found for this serial');
      const targets = {
        receive: SerialReturnStatus.RECEIVED,
        restock: SerialReturnStatus.RESTOCKED,
        dispose: SerialReturnStatus.DISPOSED,
      };
      const target = targets[operation];
      if (record.status === target) {
        if (operation === 'restock' && record.restockLocationId !== locationId) {
          throw new ConflictException('Return already restocked to another location');
        }
        return serialize(record);
      }
      const requiredStatus = operation === 'receive' ? 'AUTHORIZED' : 'RECEIVED';
      if (record.status !== requiredStatus) throw new ConflictException('Return is not ready for this operation');

      const serial = await this.requireSerial(tx, scope);
      if (serial.status !== 'SHIPPED') throw new ConflictException('Serial is no longer awaiting return');

      const actions = {
        receive: AUDIT_ACTION.PRODUCT_SERIAL_RETURN_RECEIVED,
        restock: AUDIT_ACTION.PRODUCT_SERIAL_RETURN_RESTOCKED,
        dispose: AUDIT_ACTION.PRODUCT_SERIAL_RETURN_DISPOSED,
      };
      let stockMovementId: string | undefined;
      if (operation === 'restock') {
        if (!locationId) throw new BadRequestException('Select a storage location');
        stockMovementId = await this.restock(tx, record, actorUserId, serial.lotId, locationId);
      } else if (operation === 'dispose') {
        await tx.productSerial.update({ where: { id: serial.id }, data: { status: 'DISPOSED' } });
      }
      const now = new Date();
      const updated = await tx.serialReturn.update({
        where: { id: record.id },
        data: operation === 'receive'
          ? { status: target, receivedAt: now }
          : { status: target, resolvedAt: now, restockLocationId: locationId ?? null },
      });
      await this.audit(tx, updated, actorUserId, actions[operation], stockMovementId);
      return serialize(updated);
    });
  }

  private async restock(tx: Prisma.TransactionClient, record: SerialReturn,
    actorUserId: string, lotId: string | null, locationId: string) {
    const { organizationId, warehouseId, productId } = record;
    const location = await tx.warehouseLocation.findFirst({
      where: {
        id: locationId, warehouseId, isActive: true, kind: WarehouseLocationKind.STORAGE,
        code: { not: UNALLOCATED_CODE }, warehouse: { organizationId, isActive: true },
      },
      select: { id: true },
    });
    if (!location) throw new NotFoundException('Storage location not found in return warehouse');
    const product = await tx.product.findFirst({
      where: { id: productId, organizationId, isActive: true }, select: { id: true },
    });
    if (!product) throw new ConflictException('Cannot restock an inactive product');

    await tx.inventory.upsert({
      where: { warehouseId_productId: { warehouseId, productId } },
      create: { warehouseId, productId, quantity: unit },
      update: { quantity: { increment: unit } },
    });
    await creditWarehouseLot(tx, {
      organizationId, warehouseId, productId, locationId: location.id, quantity: unit,
      ...(lotId ? { lotId } : {}),
    });
    const movement = await tx.stockMovement.create({
      data: {
        operationId: record.id, warehouseId, productId, createdById: actorUserId,
        type: StockMovementType.RECEIPT, delta: unit, note: 'Serial return restocked',
      },
      select: { id: true },
    });
    await tx.productSerial.update({
      where: { id: record.serialId },
      data: { status: 'AVAILABLE', warehouseId, locationId: location.id },
    });
    return movement.id;
  }

  private async requireSerial(db: Prisma.TransactionClient, scope: SerialReturnScope) {
    const { serialId, ...productScope } = scope;
    const serial = await db.productSerial.findFirst({ where: { ...productScope, id: serialId } });
    if (!serial) throw new NotFoundException('Serial not found for this product in this organization');
    return serial;
  }

  private auditScope({ organizationId, serialId }: SerialReturnScope) {
    return { organizationId, entityType: AUDIT_ENTITY_TYPE.PRODUCT_SERIAL, entityId: serialId };
  }

  private async audit(tx: Prisma.TransactionClient, record: SerialReturn,
    actorUserId: string, action: AuditAction, stockMovementId?: string) {
    const { organizationId, serialId, shipmentEventId, warehouseId, productId, restockLocationId } = record;
    await tx.auditLog.create({ data: createAuditLogData({
      organizationId, actorUserId, action, entityType: AUDIT_ENTITY_TYPE.PRODUCT_SERIAL, entityId: serialId,
      metadata: {
        returnId: record.id, shipmentEventId, warehouseId, productId,
        ...(restockLocationId ? { locationId: restockLocationId } : {}),
        ...(stockMovementId ? { stockMovementId, operationId: record.id } : {}),
      },
    }) });
  }

  private async transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await this.prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2034', 'P2002'].includes(error.code)) {
          throw error;
        }
      }
    }
    throw new ConflictException('Concurrent return update. Retry the request');
  }
}
