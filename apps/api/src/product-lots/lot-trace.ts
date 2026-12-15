import { Prisma } from '../generated/prisma/client.js';
import type { LotTraceEventDto } from './dto/lot.dto.js';

function object(value: Prisma.JsonValue | undefined): Prisma.JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function array(value: Prisma.JsonValue | undefined): Prisma.JsonValue[] {
  return Array.isArray(value) ? value : [];
}
function str(value: Prisma.JsonValue | undefined): string | null {
  return typeof value === 'string' ? value : null;
}
function uuid(value: Prisma.JsonValue | undefined): string | null {
  const text = str(value);
  return text && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text) ? text : null;
}

// Read a consistent snapshot; use only organization-scoped audit and business rows.
export async function readLotTrace(tx: Prisma.TransactionClient, organizationId: string, productId: string, lotId: string) {
  const rows = await tx.salesLotAllocation.findMany({ where: { productId, lotId,
    allocation: { salesOrderItem: { salesOrder: { organizationId } } } },
    include: { allocation: { include: { salesOrderItem: { include: { salesOrder: true } },
      inventory: { include: { location: true } } } } },
    orderBy: [{ salesOrderItemId: 'asc' }, { locationId: 'asc' }] });
  const allocations = rows.map(row => {
    const order = row.allocation.salesOrderItem.salesOrder;
    return { salesOrderId: order.id, salesOrderNumber: order.number, salesOrderStatus: order.status,
      salesOrderItemId: row.salesOrderItemId, customerId: order.customerId, customerName: order.customerNameSnapshot,
      warehouseId: row.warehouseId, locationId: row.locationId, locationCode: row.allocation.inventory.location.code,
      quantity: row.quantity.toString() };
  });
  const audit = await tx.auditLog.findMany({ where: { organizationId, OR: [
    { entityType: 'ProductLot', entityId: lotId, action: { in: ['PRODUCT_LOT_CREATED', 'PRODUCT_LOT_RECEIVED', 'PRODUCT_LOT_SHIPPED', 'PRODUCT_LOT_RECALLED'] } },
    { action: { in: ['LOCATION_STOCK_TRANSFERRED', 'INVENTORY_TRANSFERRED', 'INVENTORY_ISSUED', 'INVENTORY_ADJUSTED'] }, metadata: { path: ['lotId'], equals: lotId } },
    { action: { in: ['SALES_ORDER_PICKED', 'SALES_ORDER_PACKED', 'SALES_ORDER_STAGED'] }, metadata: { path: ['lots'], array_contains: [{ lotId }] } },
    { action: 'SALES_ORDER_RESERVED', metadata: { path: ['items'], array_contains: [{ lots: [{ lotId }] }] } },
    { action: 'SALES_ORDER_CANCELLED', metadata: { path: ['releasedLots'], array_contains: [{ lotId }] } },
  ] }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const movementIds = audit.flatMap(row => {
    const id = uuid(object(row.metadata).stockMovementId);
    return id ? [id] : [];
  });
  const movements = await tx.stockMovement.findMany({ where: { id: { in: movementIds }, productId,
    warehouse: { organizationId }, product: { organizationId } },
    include: { purchaseReceipt: { include: { purchaseOrder: { include: { supplier: true } } } },
      salesFulfillment: { include: { salesOrder: true } } } });
  const movementById = new Map(movements.map(row => [row.id, row]));
  const orderIds = audit.flatMap(row => row.entityType === 'SalesOrder' && row.entityId ? [row.entityId] : []);
  const orders = await tx.salesOrder.findMany({ where: { id: { in: orderIds }, organizationId,
    items: { some: { productId } } }, select: { id: true, number: true, customerId: true, customerNameSnapshot: true, warehouseId: true } });
  const orderById = new Map(orders.map(row => [row.id, row]));
  const events: LotTraceEventDto[] = [];
  for (const row of audit) {
    const meta = object(row.metadata);
    const movement = movementById.get(uuid(meta.stockMovementId) ?? '');
    const receipt = movement?.purchaseReceipt;
    const purchase = receipt?.purchaseOrder.organizationId === organizationId && receipt.purchaseOrder.supplier.organizationId === organizationId ? receipt.purchaseOrder : null;
    const fulfillment = movement?.salesFulfillment;
    const sale = fulfillment?.salesOrder.organizationId === organizationId ? fulfillment.salesOrder :
      row.entityType === 'SalesOrder' ? orderById.get(row.entityId ?? '') : undefined;
    const base = {
      eventId: row.id, action: row.action, createdAt: row.createdAt.toISOString(),
      quantity: str(meta.quantity), delta: str(meta.delta), reason: str(meta.reason),
      warehouseId: uuid(meta.warehouseId) ?? sale?.warehouseId ?? movement?.warehouseId ?? null,
      locationId: uuid(meta.locationId), fromWarehouseId: uuid(meta.fromWarehouseId), toWarehouseId: uuid(meta.toWarehouseId),
      fromLocationId: uuid(meta.fromLocationId), toLocationId: uuid(meta.toLocationId),
      stockMovementId: movement?.id ?? null,
      operationId: uuid(meta.operationId) ?? (row.entityType === 'InventoryOperation' ? row.entityId : null),
      purchaseReceiptId: purchase ? receipt?.id ?? null : null, purchaseOrderId: purchase?.id ?? null,
      purchaseOrderNumber: purchase?.number ?? null, supplierId: purchase?.supplierId ?? null, supplierName: purchase?.supplier.name ?? null,
      salesOrderId: sale?.id ?? null, salesOrderNumber: sale?.number ?? null, salesOrderItemId: uuid(meta.salesOrderItemId),
      fulfillmentId: fulfillment && sale?.id === fulfillment.salesOrderId ? fulfillment.id : null,
      customerId: sale?.customerId ?? null, customerName: sale?.customerNameSnapshot ?? null,
    };
    if (row.entityType !== 'SalesOrder') { events.push(base); continue; }
    if (!sale) continue;
    if (row.action === 'SALES_ORDER_RESERVED') {
      for (const item of array(meta.items).map(object)) {
        for (const part of array(item.lots).map(object)) {
          if (part.lotId === lotId) events.push({ ...base, salesOrderItemId: uuid(item.salesOrderItemId),
            locationId: uuid(part.locationId), quantity: str(part.quantity) });
        }
      }
    } else {
      for (const part of array(row.action === 'SALES_ORDER_CANCELLED' ? meta.releasedLots : meta.lots).map(object)) {
        if (part.lotId === lotId) events.push({ ...base, salesOrderItemId: uuid(part.salesOrderItemId) ?? base.salesOrderItemId,
          locationId: uuid(part.locationId) ?? base.locationId, quantity: str(part.quantity) });
      }
    }
  }
  return { allocations, events };
}
