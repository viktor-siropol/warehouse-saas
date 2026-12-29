import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import type { PolicyViewDto, SavePolicyDto } from './policy.dto.js';
import { suggestReorder } from './suggestion.js';

type Scope = { organizationId: string; warehouseId: string; productId: string };
type Tx = Prisma.TransactionClient;

@Injectable()
export class PolicyService {
  constructor(private readonly db: PrismaService) {}

  private async find(tx: Tx, scope: Scope): Promise<PolicyViewDto | null> {
    const row = await tx.replenishmentPolicy.findFirst({
      where: scope, include: { inventory: { select: { reorderPoint: true } } },
    });
    if (!row) return null;
    return {
      warehouseId: row.warehouseId, productId: row.productId, version: row.version,
      reorderPoint: row.inventory.reorderPoint.toFixed(), targetStock: row.targetStock.toFixed(),
      safetyStock: row.safetyStock.toFixed(), dailyDemand: row.dailyDemand.toFixed(),
      leadTimeDays: row.leadTimeDays, packageCode: row.packageCode,
    };
  }

  async read(scope: Scope) {
    const result = await this.db.$transaction(tx => this.find(tx, scope), { isolationLevel: 'RepeatableRead' });
    if (!result) throw new NotFoundException('Replenishment policy not found');
    return result;
  }

  async save(scope: Scope, actorUserId: string, input: SavePolicyDto) {
    const { organizationId, warehouseId, productId } = scope;
    const { safetyStock, dailyDemand, leadTimeDays, targetStock, reorderPoint, version } = input;
    const packageCode = input.packageCode ?? null;
    try {
      return await this.db.$transaction(async tx => {
        const active = await tx.$queryRaw<{ enabled: boolean }[]>`
          SELECT (p."isActive" AND w."isActive") AS enabled
          FROM "Warehouse" w JOIN "Product" p ON w."organizationId" = p."organizationId"
          WHERE w.id = ${warehouseId}::uuid AND p.id = ${productId}::uuid
          AND w."organizationId" = ${organizationId}::uuid FOR SHARE OF w, p`;
        if (!active.length) throw new NotFoundException('Warehouse or product not found');
        if (!active[0]?.enabled) throw new ConflictException('Inactive warehouse or product');
        let multiple = '0.001';
        if (packageCode !== null) {
          const packs = await tx.$queryRaw<{ factor: string }[]>`
            SELECT "basePerUnit"::text AS factor FROM "ProductPackaging"
            WHERE "organizationId" = ${organizationId}::uuid AND "productId" = ${productId}::uuid
            AND "code" = ${packageCode} AND "isActive" FOR SHARE`;
          if (!packs[0]) throw new BadRequestException('Unknown or inactive package');
          multiple = packs[0].factor;
        }
        try {
          const preview = suggestReorder({ safetyStock, dailyDemand, leadTimeDays, targetStock,
            reorderPoint, orderMultiple: multiple, quantity: '0', reservedQuantity: '0', incoming: '0' });
          if (new Prisma.Decimal(targetStock).lte(preview.threshold)) throw new RangeError('Target must exceed threshold');
        } catch (e) {
          if (e instanceof RangeError) throw new BadRequestException(e.message);
          throw e;
        }
        const key = { warehouseId, productId };
        const before = await this.find(tx, scope);
        if ((before?.version ?? 0) !== version) {
          throw new ConflictException('Reload the current policy');
        }
        await tx.inventory.upsert({
          where: { warehouseId_productId: key }, create: { ...key, reorderPoint }, update: { reorderPoint },
        });
        const data = { safetyStock, dailyDemand, leadTimeDays, targetStock, packageCode, version: version + 1 };
        if (before) {
          const changed = await tx.replenishmentPolicy.updateMany({ where: { ...scope, version }, data });
          if (changed.count !== 1) throw new ConflictException('Stale policy');
        } else {
          await tx.replenishmentPolicy.create({ data: { ...scope, ...data } });
        }
        const result = await this.find(tx, scope);
        if (!result) throw new ConflictException('Policy unavailable');
        await tx.auditLog.create({ data: createAuditLogData({
          organizationId, actorUserId, action: AUDIT_ACTION.REPLENISHMENT_POLICY_SAVED,
          entityType: AUDIT_ENTITY_TYPE.REPLENISHMENT_POLICY, entityId: productId,
          metadata: { warehouseId, productId, before: before ? { ...before } : null, after: { ...result } },
        }) });
        return result;
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (['P2002','P2034'].includes(error.code) || (error.code === 'P2010' && error.meta?.code === '40001'))) {
        throw new ConflictException('Concurrent policy change');
      }
      throw error;
    }
  }
}
