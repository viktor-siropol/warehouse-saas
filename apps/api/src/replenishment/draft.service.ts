import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import { activePackage, basePrice, inboundQuantity } from '../units/inbound.js';
import { ProcurementService } from './procurement.service.js';
import type { SuggestedDraftDto, SuggestedDraftViewDto } from './draft.dto.js';

function isTransactionConflict(error: unknown): boolean {
  const pending: unknown[] = [error];
  const seen = new Set<object>();
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value);
    const info = value as Record<string, unknown>;
    if (info.code === 'P2034' || info.kind === 'TransactionWriteConflict') return true;
    for (const key of ['code', 'sqlState', 'originalCode']) {
      if (info[key] === '40001' || info[key] === '40P01') return true;
    }
    pending.push(info.cause, info.meta, info.driverAdapterError);
  }
  return false;
}

@Injectable()
export class SuggestedDraftService {
  constructor(private readonly db: PrismaService, private readonly suggestions: ProcurementService) {}

  async create(organizationId: string, actorUserId: string, input: SuggestedDraftDto): Promise<SuggestedDraftViewDto> {
    const { supplierId, warehouseId, items } = input;
    if (items.some(row => !row || Array.isArray(row))) throw new BadRequestException('Invalid item');
    const ids = items.map(i => i.productId.toLowerCase());
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Duplicate product');
    try {
      return await this.db.$transaction(async tx => {
        // A transaction-scoped lock prevents two drafts for overlapping product sets.
        // No waiting on a stale Serializable snapshot. Abort the competing request.
        const keys = ids.map(id => ['suggested-draft', organizationId, warehouseId, id].join(':').toLowerCase()).sort();
        const locks = await tx.$queryRaw<{ acquired: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtextextended(k, 0::bigint)) AS acquired
          FROM jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb) AS keys(k)`;
        if (locks.length !== keys.length || locks.some(lock => !lock.acquired)) {
          throw new ConflictException('Another draft is being created. Refresh suggestions');
        }
        const supplier = await tx.supplier.findFirst({
          where: { id: supplierId, organizationId, isActive: true }, select: { id: true },
        });
        if (!supplier) throw new NotFoundException('Active supplier not found');
        const warehouse = await tx.warehouse.findFirst({
          where: { id: warehouseId, organizationId, isActive: true }, select: { id: true },
        });
        if (!warehouse) throw new NotFoundException('Active warehouse not found');
        const overlap = await tx.purchaseOrder.findFirst({
          where: { organizationId, warehouseId, status: 'DRAFT', items: { some: { productId: { in: ids } } } },
          select: { number: true },
        });
        if (overlap) throw new ConflictException('Review existing draft ' + overlap.number);
        const lines: Prisma.PurchaseOrderItemCreateManyInput[] = [];
        const orderId = randomUUID();
        for (const item of items) {
          const { productId, unitCost } = item;
          const page = await this.suggestions.list(organizationId, { productId, warehouseId, limit: 1 }, tx);
          const row = page.items[0];
          if (!row || row.reason !== 'REORDER' || !row.suggestedQuantity ||
              row.version !== item.version || row.packageCode !== (item.packageCode ?? null) ||
              row.basePerUnit !== (item.basePerUnit ?? null) ||
              !new Prisma.Decimal(row.suggestedQuantity).eq(item.suggestedQuantity)) {
            throw new ConflictException('Suggestion changed. Refresh and review quantities');
          }
          const base = { purchaseOrderId: orderId, productId, orderedQuantity: row.suggestedQuantity };
          if (row.packageCode !== null) {
            const pack = await activePackage(tx, organizationId, productId, row.packageCode);
            if (!row.packageCount || pack.basePerUnit !== row.basePerUnit ||
                !new Prisma.Decimal(inboundQuantity(pack, row.packageCount, false)).eq(row.suggestedQuantity)) {
              throw new ConflictException('Package changed');
            }
            lines.push({ ...base, unitCost: basePrice(pack, unitCost),
              packageSnapshot: { ...pack, orderedQuantity: row.packageCount, unitCost } });
          } else {
            lines.push({ ...base, unitCost });
          }
        }
        const number = 'PO-' + new Date().getUTCFullYear() + '-' + randomUUID().slice(0, 8).toUpperCase();
        const order = await tx.purchaseOrder.create({
          data: { id: orderId, organizationId, warehouseId, supplierId, number, status: 'DRAFT',
            currency: input.currency.toUpperCase(), createdById: actorUserId },
          select: { id: true, number: true, status: true, warehouseId: true, supplierId: true, currency: true },
        });
        await tx.purchaseOrderItem.createMany({ data: lines });
        await tx.auditLog.create({ data: createAuditLogData({
          organizationId, actorUserId, entityType: AUDIT_ENTITY_TYPE.PURCHASE_ORDER, entityId: order.id,
          action: AUDIT_ACTION.PROCUREMENT_DRAFT_CREATED,
          metadata: { warehouseId, supplierId, number, currency: order.currency,
            items: items.map(i => ({ productId: i.productId, version: i.version,
              suggestedQuantity: i.suggestedQuantity, packageCode: i.packageCode ?? null })) },
        }) });
        return { ...order, itemCount: lines.length };
      }, { isolationLevel: 'Serializable', timeout: 15000 });
    } catch (error) {
      if (isTransactionConflict(error) ||
          (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw new ConflictException('Concurrent change. Refresh drafts and suggestions');
      }
      throw error;
    }
  }
}
