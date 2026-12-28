import { assertStocktakeWriter } from './stocktake-safety.js';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Stocktake } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData, type AuditAction } from '../audit/audit-log.js';
import type { ListStocktakesDto, StocktakeResponseDto } from './stocktakes.dto.js';

type Tx = Prisma.TransactionClient;
const include = { _count: { select: { lines: true } } } as const;

export function view(row: Stocktake & { _count: { lines: number } }): StocktakeResponseDto {
  const { _count, ...session } = row;
  return {
    ...session, lineCount: _count.lines,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null, submittedAt: row.submittedAt?.toISOString() ?? null,
    approvedAt: row.approvedAt?.toISOString() ?? null, reconciledAt: row.reconciledAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
  };
}

@Injectable()
export class StocktakesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(organizationId: string, q: ListStocktakesDto) {
    const rows = await this.prisma.stocktake.findMany({
      where: { organizationId, ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
        ...(q.status ? { status: q.status } : {}) },
      include, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: q.limit ?? 50, skip: q.offset ?? 0,
    });
    return rows.map(view);
  }

  async detail(organizationId: string, id: string) {
    const row = await this.prisma.stocktake.findFirst({ where: { organizationId, id }, include });
    if (!row) throw new NotFoundException('Stocktake not found');
    return view(row);
  }

  private async active(tx: Tx, organizationId: string, warehouseId: string) {
    const warehouse = await tx.warehouse.findFirst({ where: { organizationId, id: warehouseId }, select: { isActive: true } });
    if (!warehouse) throw new NotFoundException('Warehouse not found');
    if (!warehouse.isActive) throw new ConflictException('Inactive warehouse');
  }

  private async record(tx: Tx, row: StocktakeResponseDto, actorUserId: string, action: AuditAction) {
    await tx.auditLog.create({ data: createAuditLogData({
      organizationId: row.organizationId, actorUserId, action, entityType: AUDIT_ENTITY_TYPE.STOCKTAKE,
      entityId: row.id, metadata: { warehouseId: row.warehouseId, status: row.status, version: row.version, lineCount: row.lineCount,
        ...(action === AUDIT_ACTION.STOCKTAKE_STARTED
          ? { movementCount: await tx.stockMovement.count({ where: { warehouseId: row.warehouseId } }) } : {}),
      },
    }) });
    return row;
  }

  create(organizationId: string, actor: string, warehouseId: string) {
    return this.prisma.$transaction(async tx => {
      await assertStocktakeWriter(tx, organizationId, actor);
      await this.active(tx, organizationId, warehouseId);
      const row = await tx.stocktake.create({ data: { organizationId, warehouseId, createdById: actor }, include });
      return this.record(tx, view(row), actor, AUDIT_ACTION.STOCKTAKE_CREATED);
    });
  }

  async change(organizationId: string, id: string, actor: string, version: number, op: 'start' | 'cancel') {
    try {
      return await this.prisma.$transaction(async tx => {
        await assertStocktakeWriter(tx, organizationId, actor);
        const row = await tx.stocktake.findFirst({ where: { organizationId, id } });
        if (!row) throw new NotFoundException('Stocktake not found');
        const allowed = op === 'start' ? ['DRAFT'] : ['DRAFT', 'IN_PROGRESS', 'SUBMITTED', 'APPROVED'];
        if (!allowed.includes(row.status) || row.version !== version) throw new ConflictException('Invalid status or stale version');
        if (op === 'start') await this.active(tx, organizationId, row.warehouseId);
        const result = await tx.stocktake.updateMany({
          where: { organizationId, id, status: row.status, version },
          data: op === 'start'
            ? { status: 'IN_PROGRESS', startedAt: new Date(), version: { increment: 1 } }
            : { status: 'CANCELLED', cancelledAt: new Date(), version: { increment: 1 } },
        });
        if (result.count !== 1) throw new ConflictException('Concurrent stocktake change');
        if (op === 'start') await this.snapshot(tx, row);
        const changed = await tx.stocktake.findFirstOrThrow({ where: { organizationId, id }, include });
        return this.record(tx, view(changed), actor, op === 'start' ? AUDIT_ACTION.STOCKTAKE_STARTED : AUDIT_ACTION.STOCKTAKE_CANCELLED);
      }, { isolationLevel: 'RepeatableRead', timeout: 15000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException('Concurrent stocktake change');
      }
      throw error;
    }
  }

  private async snapshot(tx: Tx, row: Stocktake) {
    const { organizationId, warehouseId, id: stocktakeId } = row;
    const bins = await tx.locationInventory.findMany({
      where: { warehouseId, quantity: { gt: 0 } },
      include: { lotInventories: true, serials: { select: { id: true, lotId: true } } },
    });
    const lines: Prisma.StocktakeLineCreateManyInput[] = [];
    for (const bin of bins) {
      const base = { organizationId, warehouseId, stocktakeId, locationId: bin.locationId, productId: bin.productId };
      const buckets = new Map<string | null, Prisma.Decimal>();
      let ordinary = bin.quantity;
      for (const lot of bin.lotInventories) {
        buckets.set(lot.lotId, lot.quantity);
        ordinary = ordinary.minus(lot.quantity);
      }
      buckets.set(null, ordinary);
      for (const serial of bin.serials) {
        const amount = buckets.get(serial.lotId);
        if (!amount) throw new ConflictException('Missing serial lot balance');
        buckets.set(serial.lotId, amount.minus(1));
        lines.push({ ...base, lotId: serial.lotId, serialId: serial.id, expectedQuantity: 1 });
      }
      for (const [lotId, quantity] of buckets) {
        if (quantity.lt(0)) throw new ConflictException('Inconsistent stock balances');
        if (quantity.gt(0)) lines.push({ ...base, lotId, expectedQuantity: quantity });
      }
    }
    if (!lines.length) throw new ConflictException('No stock to count');
    for (let i = 0; i < lines.length; i += 500) {
      await tx.stocktakeLine.createMany({ data: lines.slice(i, i + 500) });
    }
  }
}
