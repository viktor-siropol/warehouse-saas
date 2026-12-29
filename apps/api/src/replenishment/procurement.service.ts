import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { suggestReorder } from './suggestion.js';
import type { ProcurementLineDto, ProcurementPageDto, ProcurementQueryDto } from './procurement.dto.js';

type Row = {
  warehouseId: string; warehouseCode: string; productId: string; sku: string; productName: string;
  version: number; quantity: Prisma.Decimal; reservedQuantity: Prisma.Decimal; blocked: Prisma.Decimal;
  incoming: Prisma.Decimal; available: Prisma.Decimal; projected: Prisma.Decimal; threshold: Prisma.Decimal;
  safetyStock: Prisma.Decimal; dailyDemand: Prisma.Decimal; leadTimeDays: number;
  reorderPoint: Prisma.Decimal; targetStock: Prisma.Decimal; packageCode: string | null;
  basePerUnit: Prisma.Decimal | null;
};

function line(r: Row): ProcurementLineDto {
  const common = {
    warehouseId: r.warehouseId, warehouseCode: r.warehouseCode, productId: r.productId,
    sku: r.sku, productName: r.productName, version: r.version,
    quantity: r.quantity.toFixed(), reservedQuantity: r.reservedQuantity.toFixed(),
    excluded: r.blocked.toFixed(), available: r.available.toFixed(), incoming: r.incoming.toFixed(),
    projected: r.projected.toFixed(), threshold: r.threshold.toFixed(), reorderPoint: r.reorderPoint.toFixed(),
    targetStock: r.targetStock.toFixed(), packageCode: r.packageCode,
    basePerUnit: r.basePerUnit?.toFixed() ?? null, packageCount: null, suggestedQuantity: null,
  };
  if (r.packageCode !== null && !r.basePerUnit) return { ...common, reason: 'PACKAGE_UNAVAILABLE' };
  try {
    const plan = suggestReorder({
      quantity: common.available, reservedQuantity: '0', incoming: common.incoming,
      reorderPoint: common.reorderPoint, targetStock: common.targetStock, leadTimeDays: r.leadTimeDays,
      safetyStock: r.safetyStock.toFixed(), dailyDemand: r.dailyDemand.toFixed(),
      orderMultiple: common.basePerUnit ?? '0.001',
    });
    if ((plan.reason !== 'REORDER' && plan.reason !== 'SUFFICIENT') || plan.threshold !== common.threshold || plan.projected !== common.projected) {
      return { ...common, reason: 'REVIEW' };
    }
    const packageCount = r.basePerUnit
      ? new Prisma.Decimal(plan.suggestedQuantity).div(r.basePerUnit).toFixed(0) : null;
    return { ...common, reason: plan.reason, suggestedQuantity: plan.suggestedQuantity, packageCount };
  } catch (e) {
    if (e instanceof RangeError) return { ...common, reason: 'REVIEW' };
    throw e;
  }
}

@Injectable()
export class ProcurementService {
  constructor(private readonly db: PrismaService) {}

  async list(organizationId: string, query: ProcurementQueryDto, tx: Prisma.TransactionClient = this.db): Promise<ProcurementPageDto> {
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    const rows = await tx.$queryRaw<Row[]>`
      WITH base AS (
        SELECT r."warehouseId", r."productId", r.version, w.code AS "warehouseCode",
          p.sku, p.name AS "productName", i.quantity, i."reservedQuantity", i."reorderPoint",
          r."safetyStock", r."dailyDemand", r."leadTimeDays", r."targetStock", r."packageCode",
          k."basePerUnit",
          GREATEST(i."reorderPoint", r."safetyStock" + r."dailyDemand" * r."leadTimeDays") AS threshold,
          COALESCE((
            SELECT SUM(GREATEST(0, li.quantity - li."reservedQuantity"))
            FROM "LotInventory" li JOIN "ProductLot" l ON l.id = li."lotId" AND l."productId" = li."productId"
            WHERE li."warehouseId" = r."warehouseId" AND li."productId" = r."productId"
              AND l."organizationId" = r."organizationId"
              AND (l."recalledAt" IS NOT NULL OR l."expiryDate" < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date)
          ), 0) AS blocked,
          COALESCE((
            SELECT SUM(GREATEST(0, x."orderedQuantity" - x."receivedQuantity"))
            FROM "PurchaseOrderItem" x JOIN "PurchaseOrder" po ON po.id = x."purchaseOrderId"
            WHERE x."productId" = r."productId" AND po."warehouseId" = r."warehouseId"
              AND po."organizationId" = r."organizationId"
              AND po.status IN ('SUBMITTED', 'PARTIALLY_RECEIVED')
          ), 0) AS incoming
        FROM "ReplenishmentPolicy" r
        JOIN "Inventory" i USING ("warehouseId", "productId")
        JOIN "Warehouse" w ON w.id = r."warehouseId" AND w."organizationId" = r."organizationId"
        JOIN "Product" p ON p.id = r."productId" AND p."organizationId" = r."organizationId"
        LEFT JOIN "ProductPackaging" k ON k."organizationId" = r."organizationId"
          AND k."productId" = r."productId" AND k.code = r."packageCode" AND k."isActive"
        WHERE r."organizationId" = ${organizationId}::uuid AND w."isActive" AND p."isActive"
          AND i."reorderPoint" > 0
          AND (${query.warehouseId ?? null}::uuid IS NULL OR r."warehouseId" = ${query.warehouseId ?? null}::uuid)
          AND (${query.productId ?? null}::uuid IS NULL OR r."productId" = ${query.productId ?? null}::uuid)
      ), balances AS (
        SELECT base.*, quantity - "reservedQuantity" - blocked AS available FROM base
      )
      SELECT balances.*, available + incoming AS projected FROM balances
      WHERE ${query.mode === 'all'}::boolean OR available + incoming <= threshold OR available < 0
      ORDER BY "warehouseId", "productId"
      LIMIT ${limit + 1} OFFSET ${offset}`;
    return { items: rows.slice(0, limit).map(line), hasMore: rows.length > limit, limit, offset,
      incomingBasis: 'ALL_CONFIRMED_NO_ETA' };
  }
}
