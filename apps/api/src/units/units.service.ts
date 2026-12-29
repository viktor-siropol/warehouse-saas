import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import { toBase } from './unit-conversion.js';
import type { AddUnitPackageDto, EditUnitPackageDto, PreviewUnitDto, UnitProfileViewDto } from './units.dto.js';

type Tx = Prisma.TransactionClient;
type Scope = { organizationId: string; productId: string };
type Change = AddUnitPackageDto | EditUnitPackageDto;

@Injectable()
export class UnitsService {
  constructor(private readonly db: PrismaService) {}

  private async read(tx: Tx, scope: Scope): Promise<UnitProfileViewDto> {
    const row = await tx.productUnitProfile.findUnique({
      where: { organizationId_productId: scope },
      include: { packages: { orderBy: { code: 'asc' } } },
    });
    if (!row) throw new NotFoundException('Unit profile not found');
    return {
      productId: row.productId, baseCode: row.baseCode, version: row.version,
      packages: row.packages.map(p => ({
        id: p.id, code: p.code, basePerUnit: p.basePerUnit.toFixed(),
        wholeOnly: p.wholeOnly, isActive: p.isActive,
      })),
    };
  }

  get(scope: Scope) {
    return this.db.$transaction(tx => this.read(tx, scope), { isolationLevel: 'RepeatableRead' });
  }

  async preview(scope: Scope, input: PreviewUnitDto) {
    const profile = await this.get(scope);
    const units = profile.packages.filter(p => p.isActive && p.code === input.code);
    const baseQuantity = toBaseChecked(profile.baseCode, units, input.code, input.quantity, input.serialized);
    return { ...input, baseCode: profile.baseCode, baseQuantity, version: profile.version };
  }

  private async write(scope: Scope, actorUserId: string, operation: (tx: Tx) => Promise<void>) {
    try {
      return await this.db.$transaction(async tx => {
        const product = await tx.product.findFirst({
          where: { id: scope.productId, organizationId: scope.organizationId },
          select: { isActive: true },
        });
        if (!product) throw new NotFoundException('Product not found');
        if (!product.isActive) throw new ConflictException('Inactive product');
        const before = await tx.productUnitProfile.findUnique({
          where: { organizationId_productId: scope }, select: { version: true },
        });
        await operation(tx);
        const result = await this.read(tx, scope);
        await tx.auditLog.create({ data: createAuditLogData({
          organizationId: scope.organizationId, actorUserId,
          action: AUDIT_ACTION.UNIT_PROFILE_CHANGED,
          entityType: AUDIT_ENTITY_TYPE.UNIT_PROFILE, entityId: scope.productId,
          metadata: { productId: scope.productId, baseCode: result.baseCode,
            previousVersion: before?.version ?? null, version: result.version,
            packages: result.packages.map(p => ({ ...p })) },
        }) });
        return result;
      }, { isolationLevel: 'RepeatableRead' });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
        throw new ConflictException('Duplicate unit or concurrent change');
      }
      throw error;
    }
  }

  create(scope: Scope, actor: string, baseCode: string) {
    return this.write(scope, actor, async tx => {
      await tx.productUnitProfile.create({ data: { ...scope, baseCode } });
    });
  }

  change(scope: Scope, actor: string, data: Change, id?: string) {
    return this.write(scope, actor, async tx => {
      const current = await this.read(tx, scope);
      if (current.version !== data.version) throw new ConflictException('Stale profile version');
      const code = 'code' in data ? data.code : current.packages.find(p => p.id === id)?.code;
      if (!code) throw new NotFoundException('Package not found');
      const fields = { basePerUnit: data.basePerUnit, wholeOnly: data.wholeOnly };
      toBaseChecked(current.baseCode, [{ code, ...fields }], code, '1', false);
      const changed = await tx.productUnitProfile.updateMany({
        where: { ...scope, version: data.version }, data: { version: { increment: 1 } },
      });
      if (changed.count !== 1) throw new ConflictException('Stale profile version');
      if ('code' in data) {
        await tx.productPackaging.create({ data: { ...scope, baseCode: current.baseCode, code, ...fields } });
      } else {
        if (!id) throw new NotFoundException('Package not found');
        const updated = await tx.productPackaging.updateMany({
          where: { ...scope, id }, data: { ...fields, isActive: data.isActive },
        });
        if (updated.count !== 1) throw new NotFoundException('Package not found');
      }
    });
  }
}

function toBaseChecked(base: string, units: { code: string; basePerUnit: string; wholeOnly: boolean }[],
  code: string, amount: string, serialized: boolean) {
  try {
    return toBase({ base, units }, code, amount, serialized);
  } catch (error) {
    if (error instanceof RangeError) throw new BadRequestException(error.message);
    throw error;
  }
}
