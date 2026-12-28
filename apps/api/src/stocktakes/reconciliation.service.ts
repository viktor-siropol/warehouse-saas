import { assertStocktakeWriter, assertMovementBaseline } from './stocktake-safety.js';
import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type StocktakeLine } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import { debitWarehouseLot, creditWarehouseLot } from '../product-lots/lot-stock.js';
import { changeSerialStock, selectSerialStock } from '../product-serials/serial-stock.js';
import { view } from './stocktakes.service.js';
import type { ReconcileDto } from './reconciliation.dto.js';

type Tx = Prisma.TransactionClient;
const conflict = (message: string): never => { throw new ConflictException(message); };
const key = (product: string, location: string, lot: string | null, serial: string | null) =>
  [product, location, lot ?? '-', serial ?? '-'].join('/');

// Reconstruct the disjoint buckets used at start, including any newly populated locations.
async function compare(tx: Tx, warehouseId: string, lines: StocktakeLine[], after = false) {
  const expected = new Map<string, Prisma.Decimal>();
  for (const l of lines) {
    const quantity = after ? l.countedQuantity : l.expectedQuantity;
    if (!quantity) throw new ConflictException('Incomplete count');
    const k = key(l.productId, l.locationId, l.lotId, l.serialId);
    if (expected.has(k)) conflict('Duplicate line');
    expected.set(k, quantity);
  }
  const bins = await tx.locationInventory.findMany({
    where: { warehouseId, quantity: { gt: 0 } },
    include: { lotInventories: true, serials: { select: { id: true, lotId: true } } },
  });
  const totals = new Map<string, Prisma.Decimal>();
  const check = (k: string, actual: Prisma.Decimal) => {
    if (actual.lt(0) || !actual.eq(expected.get(k) ?? 0)) conflict('Stock changed since snapshot');
    expected.delete(k);
  };
  for (const bin of bins) {
    const { productId, locationId } = bin;
    totals.set(productId, bin.quantity.plus(totals.get(productId) ?? 0));
    const buckets = new Map<string | null, Prisma.Decimal>();
    let bulk = bin.quantity;
    for (const lot of bin.lotInventories) {
      buckets.set(lot.lotId, lot.quantity);
      bulk = bulk.minus(lot.quantity);
    }
    buckets.set(null, bulk);
    for (const serial of bin.serials) {
      check(key(productId, locationId, serial.lotId, serial.id), new Prisma.Decimal(1));
      const q = buckets.get(serial.lotId);
      if (!q) throw new ConflictException('Missing serial lot');
      buckets.set(serial.lotId, q.minus(1));
    }
    for (const [lot, q] of buckets) check(key(productId, locationId, lot, null), q);
  }
  for (const q of expected.values()) if (!q.eq(0)) conflict('Missing stock bucket');
  const inventory = await tx.inventory.findMany({ where: { warehouseId } });
  for (const row of inventory) {
    if (!row.quantity.eq(totals.get(row.productId) ?? 0) || row.quantity.lt(row.reservedQuantity)) {
      conflict('Aggregate balance mismatch');
    }
    totals.delete(row.productId);
  }
  if (totals.size) conflict('Missing aggregate inventory');
}

@Injectable()
export class ReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  async run(organizationId: string, id: string, actorUserId: string, version: number, input?: ReconcileDto) {
    try {
      return await this.prisma.$transaction(async tx => {
        await assertStocktakeWriter(tx, organizationId, actorUserId);
        const session = await tx.stocktake.findFirst({ where: { organizationId, id }, include: { warehouse: true } });
        if (!session) throw new NotFoundException('Stocktake not found');
        if (!session.warehouse.isActive) conflict('Inactive warehouse');
        const { warehouseId } = session;
        const changed = await tx.stocktake.updateMany({
          where: { organizationId, id, version, status: input ? 'APPROVED' : 'SUBMITTED' },
          data: input
            ? { status: 'RECONCILED', reconciledAt: new Date(), version: { increment: 1 } }
            : { status: 'APPROVED', approvedAt: new Date(), version: { increment: 1 } },
        });
        if (changed.count !== 1) conflict('Stale version or invalid status');
        const lines = await tx.stocktakeLine.findMany({
          where: { organizationId, warehouseId, stocktakeId: id },
          orderBy: [{ productId: 'asc' }, { locationId: 'asc' }, { id: 'asc' }],
          include: { serial: true, location: true },
        });
        if (!lines.length || lines.some(l => l.countedQuantity === null)) conflict('Incomplete stocktake');
        await assertMovementBaseline(tx, organizationId, warehouseId, id);
        await compare(tx, warehouseId, lines);
        const differences = lines.filter(l => !l.expectedQuantity.eq(l.countedQuantity!));
        const losses = differences.flatMap(l => l.serialId ? [l.serialId] : []);
        if (input) {
          const confirmed = new Set(input.disposeSerialIds);
          if (losses.length !== confirmed.size || losses.some(serial => !confirmed.has(serial))) {
            conflict('Explicit confirmation required for exactly the missing serials');
          }
          for (const line of differences) {
            const { productId, locationId, lotId, serialId } = line;
            const delta = line.countedQuantity!.minus(line.expectedQuantity);
            const operationId = randomUUID();
            const note = 'Stocktake ' + id + ' / ' + line.id + ' / ' + input.reason.trim();
            const scope = { organizationId, warehouseId, productId, locationId, ...(lotId ? { lotId } : {}) };
            if (!line.location.isActive) conflict('Inactive location');
            const selected = line.serial ? await selectSerialStock(tx, {
              ...scope, serialNumbers: [line.serial.serialNumber],
            }) : [];
            if (serialId && (!delta.eq(-1) || selected[0]?.id !== serialId)) conflict('Invalid serial adjustment');
            const where = { warehouseId_productId: { warehouseId, productId } };
            const balance = await tx.inventory.findUniqueOrThrow({ where });
            const next = balance.quantity.plus(delta);
            if (next.lt(balance.reservedQuantity) || next.gt('999999999999999.999')) conflict('Invalid inventory balance');
            if (delta.lt(0)) {
              await debitWarehouseLot(tx, { ...scope, quantity: delta.abs(), requireUsable: false,
                selectedIds: selected.map(s => s.id) });
              await tx.inventory.update({ where, data: { quantity: { decrement: delta.abs() } } });
            } else {
              if (line.location.kind !== 'STORAGE') conflict('Positive adjustment requires storage');
              await tx.inventory.update({ where, data: { quantity: { increment: delta } } });
              await creditWarehouseLot(tx, { ...scope, quantity: delta });
            }
            const movement = await tx.stockMovement.create({ data: {
              warehouseId, productId, operationId, createdById: actorUserId, type: 'ADJUSTMENT', delta, note,
            } });
            if (serialId) await changeSerialStock(tx, selected, {
              organizationId, userId: actorUserId, operationId, action: 'PRODUCT_SERIAL_ADJUSTED_OUT',
              status: 'DISPOSED', warehouseId: null, locationId: null, stockMovementId: movement.id, note,
            });
            await tx.auditLog.create({ data: createAuditLogData({
              organizationId, actorUserId, action: AUDIT_ACTION.INVENTORY_ADJUSTED,
              entityType: AUDIT_ENTITY_TYPE.INVENTORY_OPERATION, entityId: operationId,
              metadata: { stocktakeId: id, lineId: line.id, stockMovementId: movement.id, warehouseId, productId,
                locationId, lotId, serialId, delta: delta.toFixed(), note, ...(serialId ? { serialCount: 1 } : {}) },
            }) });
          }
          await compare(tx, warehouseId, lines, true);
        }
        await tx.auditLog.create({ data: createAuditLogData({
          organizationId, actorUserId, entityType: AUDIT_ENTITY_TYPE.STOCKTAKE, entityId: id,
          action: input ? AUDIT_ACTION.STOCKTAKE_RECONCILED : AUDIT_ACTION.STOCKTAKE_APPROVED,
          metadata: { warehouseId, version: version + 1, differences: differences.length,
            ...(input ? { reason: input.reason.trim(), disposedSerialIds: losses } : {}) },
        }) });
        return view(await tx.stocktake.findFirstOrThrow({ where: { organizationId, id },
          include: { _count: { select: { lines: true } } } }));
      }, { isolationLevel: 'Serializable', timeout: 30000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException('Concurrent stock change. Refresh the session');
      }
      throw error;
    }
  }
}
