import { assertStocktakeWriter } from './stocktake-safety.js';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import type { CountingPageDto, CountingQueryDto, CountingResultDto } from './counting.dto.js';

type Command = { op: 'submit' }
  | { op: 'count'; lineId: string; lineVersion: number; countedQuantity: string }
  | { op: 'recount'; lineId: string; lineVersion: number };

const actions = {
  count: AUDIT_ACTION.STOCKTAKE_COUNTED,
  submit: AUDIT_ACTION.STOCKTAKE_SUBMITTED,
  recount: AUDIT_ACTION.STOCKTAKE_RECOUNT_REQUESTED,
};

@Injectable()
export class CountingService {
  constructor(private readonly prisma: PrismaService) {}

  lines(organizationId: string, id: string, q: CountingQueryDto): Promise<CountingPageDto> {
    return this.prisma.$transaction(async tx => {
      const session = await tx.stocktake.findFirst({ where: { organizationId, id } });
      if (!session) throw new NotFoundException('Stocktake not found');
      const scope = { organizationId, stocktakeId: id };
      const where = {
        ...scope, ...(q.productId ? { productId: q.productId } : {}),
        ...(q.locationId ? { locationId: q.locationId } : {}),
        ...(q.lotId ? { lotId: q.lotId } : {}),
        ...(q.serialId ? { serialId: q.serialId } : {}),
      };
      const rows = await tx.stocktakeLine.findMany({
        where, take: q.limit ?? 50, skip: q.offset ?? 0,
        orderBy: [{ locationId: 'asc' }, { productId: 'asc' }, { id: 'asc' }],
        include: {
          product: { select: { sku: true, name: true } }, location: { select: { code: true } },
          lot: { select: { code: true } }, serial: { select: { serialNumber: true } },
        },
      });
      return {
        id, version: session.version, status: session.status, submittedAt: session.submittedAt?.toISOString() ?? null,
        total: await tx.stocktakeLine.count({ where: scope }),
        remaining: await tx.stocktakeLine.count({ where: { ...scope, countedQuantity: null } }),
        matched: await tx.stocktakeLine.count({ where }),
        items: rows.map(row => ({
          id: row.id, productId: row.productId, sku: row.product.sku, productName: row.product.name,
          locationId: row.locationId, locationCode: row.location.code,
          lotId: row.lotId, lotCode: row.lot?.code ?? null, serialId: row.serialId,
          serialNumber: row.serial?.serialNumber ?? null, expectedQuantity: row.expectedQuantity.toFixed(),
          countedQuantity: row.countedQuantity?.toFixed() ?? null,
          difference: row.countedQuantity?.minus(row.expectedQuantity).toFixed() ?? null,
          countedById: row.countedById, countedAt: row.countedAt?.toISOString() ?? null, version: row.version,
        })),
      };
    }, { isolationLevel: 'RepeatableRead' });
  }

  change(organizationId: string, id: string, actorUserId: string, version: number, cmd: Command): Promise<CountingResultDto> {
    return this.prisma.$transaction(async tx => {
      const scope = { organizationId, stocktakeId: id };
      await assertStocktakeWriter(tx, organizationId, actorUserId, cmd.op !== 'recount');
      const session = await tx.stocktake.findFirst({ where: { organizationId, id } });
      if (!session) throw new NotFoundException('Stocktake not found');
      const warehouse = await tx.warehouse.findFirst({
        where: { organizationId, id: session.warehouseId, isActive: true }, select: { id: true },
      });
      if (!warehouse) throw new ConflictException('Inactive warehouse');

      // Acquire the session row before any line write. Failures roll back the version and state.
      const changed = await tx.stocktake.updateMany({
        where: { organizationId, id, version, status: cmd.op === 'recount' ? 'SUBMITTED' : 'IN_PROGRESS' },
        data: {
          version: { increment: 1 },
          ...(cmd.op === 'submit' ? { status: 'SUBMITTED' as const, submittedAt: new Date() } : {}),
          ...(cmd.op === 'recount' ? { status: 'IN_PROGRESS' as const, submittedAt: null } : {}),
        },
      });
      if (changed.count !== 1) throw new ConflictException('Refresh stocktake status and version');
      const metadata: Record<string, string | number | null> = { version: version + 1, warehouseId: session.warehouseId };
      if (cmd.op === 'submit') {
        const total = await tx.stocktakeLine.count({ where: scope });
        if (!total || await tx.stocktakeLine.count({ where: { ...scope, countedQuantity: null } })) {
          throw new ConflictException('Count all lines before submitting');
        }
        metadata.total = total;
      } else {
        const where = { ...scope, id: cmd.lineId };
        const line = await tx.stocktakeLine.findFirst({ where });
        if (!line) throw new NotFoundException('Stocktake line not found');
        if (line.version !== cmd.lineVersion) throw new ConflictException('Refresh line version');
        const value = cmd.op === 'count' ? new Prisma.Decimal(cmd.countedQuantity) : null;
        if (line.serialId && value && !value.eq(0) && !value.eq(1)) {
          throw new BadRequestException('Serial count must be zero or one');
        }
        Object.assign(metadata, {
          lineId: line.id, lineVersion: line.version + 1, previousQuantity: line.countedQuantity?.toFixed() ?? null,
          countedQuantity: value?.toFixed() ?? null, previousCounter: line.countedById,
          previousTime: line.countedAt?.toISOString() ?? null, expectedQuantity: line.expectedQuantity.toFixed(),
        });
        const updated = await tx.stocktakeLine.updateMany({
          where: { ...where, version: cmd.lineVersion },
          data: {
            version: { increment: 1 }, countedQuantity: value,
            countedById: value === null ? null : actorUserId, countedAt: value === null ? null : new Date(),
          },
        });
        if (updated.count !== 1) throw new ConflictException('Concurrent count');
      }
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId, action: actions[cmd.op], entityType: AUDIT_ENTITY_TYPE.STOCKTAKE, entityId: id, metadata,
      }) });
      const result = await tx.stocktake.findFirstOrThrow({ where: { organizationId, id } });
      return { id, status: result.status, version: result.version, submittedAt: result.submittedAt?.toISOString() ?? null };
    }, { isolationLevel: 'ReadCommitted' });
  }
}
