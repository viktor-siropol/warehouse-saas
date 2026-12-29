import { ApiProperty } from '@nestjs/swagger';

import { PurchaseOrderStatus, SalesOrderStatus, StockMovementType } from '../../generated/prisma/client.js';

export class NamedEntityResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  name!: string;
}

export class ActiveNamedEntityResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: Boolean })
  isActive!: boolean;
}

export class ProductReferenceResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  sku!: string;

  @ApiProperty({ type: String })
  name!: string;
}

export class CategoryReferenceResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  name!: string;
}

export class ActorReferenceResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'email' })
  email!: string;

  @ApiProperty({ type: String })
  firstName!: string;

  @ApiProperty({ type: String })
  lastName!: string;
}

export class WarehouseReferenceResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String, nullable: true })
  address!: string | null;
}

export class WarehouseResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String, nullable: true })
  address!: string | null;

  @ApiProperty({ type: Boolean })
  isActive!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

export class InventoryProductResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  sku!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: Boolean })
  isActive!: boolean;

  @ApiProperty({ type: () => CategoryReferenceResponseDto })
  category!: CategoryReferenceResponseDto;
}

export class LowStockProductResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  sku!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: () => CategoryReferenceResponseDto })
  category!: CategoryReferenceResponseDto;
}

export class WarehouseInventoryItemResponseDto {
  @ApiProperty({ type: () => InventoryProductResponseDto })
  product!: InventoryProductResponseDto;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  quantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reservedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reorderPoint!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  availableQuantity!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt!: string | null;
}

export class WarehouseInventoryResponseDto {
  @ApiProperty({ type: () => WarehouseReferenceResponseDto })
  warehouse!: WarehouseReferenceResponseDto;

  @ApiProperty({ type: () => WarehouseInventoryItemResponseDto, isArray: true })
  items!: WarehouseInventoryItemResponseDto[];
}

export class LowStockItemResponseDto {
  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  quantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reservedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reorderPoint!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  availableQuantity!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: () => LowStockProductResponseDto })
  product!: LowStockProductResponseDto;

  @ApiProperty({ type: () => NamedEntityResponseDto })
  warehouse!: NamedEntityResponseDto;
}

export class ReorderPointResponseDto {
  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  quantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reservedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reorderPoint!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: () => ProductReferenceResponseDto })
  product!: ProductReferenceResponseDto;

  @ApiProperty({ type: () => NamedEntityResponseDto })
  warehouse!: NamedEntityResponseDto;
}

export class InventoryRecordResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  productId!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  quantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reservedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reorderPoint!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

export class StockMovementRecordResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  operationId!: string | null;

  @ApiProperty({ type: String, format: 'uuid' })
  productId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  purchaseReceiptId!: string | null;

  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  createdById!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  salesFulfillmentId!: string | null;

  @ApiProperty({ enum: StockMovementType, enumName: 'StockMovementType' })
  type!: StockMovementType;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  delta!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class StockOperationResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  operationId!: string;

  @ApiProperty({ type: () => InventoryRecordResponseDto })
  inventory!: InventoryRecordResponseDto;

  @ApiProperty({ type: () => StockMovementRecordResponseDto })
  movement!: StockMovementRecordResponseDto;
}

export class StockTransferResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  operationId!: string;

  @ApiProperty({ type: () => InventoryRecordResponseDto })
  from!: InventoryRecordResponseDto;

  @ApiProperty({ type: () => InventoryRecordResponseDto })
  to!: InventoryRecordResponseDto;
}

export class StockMovementResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  operationId!: string | null;

  @ApiProperty({ enum: StockMovementType, enumName: 'StockMovementType' })
  type!: StockMovementType;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  delta!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: () => ProductReferenceResponseDto })
  product!: ProductReferenceResponseDto;

  @ApiProperty({ type: () => NamedEntityResponseDto })
  warehouse!: NamedEntityResponseDto;

  @ApiProperty({ type: () => ActorReferenceResponseDto, nullable: true })
  createdBy!: ActorReferenceResponseDto | null;
}

export class PurchaseOrderCountResponseDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  items!: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  receipts!: number;
}

export class SalesOrderCountResponseDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  items!: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  fulfillments!: number;
}

export class PurchaseOrderListResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  number!: string;

  @ApiProperty({ type: String })
  currency!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ enum: PurchaseOrderStatus, enumName: 'PurchaseOrderStatus' })
  status!: PurchaseOrderStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  submittedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  receivedAt!: string | null;

  @ApiProperty({ type: () => NamedEntityResponseDto })
  supplier!: NamedEntityResponseDto;

  @ApiProperty({ type: () => NamedEntityResponseDto })
  warehouse!: NamedEntityResponseDto;

  @ApiProperty({ type: () => PurchaseOrderCountResponseDto })
  _count!: PurchaseOrderCountResponseDto;
}

export class PurchaseOrderItemResponseDto {
  @ApiProperty({ type: 'object', nullable: true, additionalProperties: true, description: 'Original package code, baseCode, basePerUnit, wholeOnly, orderedQuantity and unitCost' })
  packageSnapshot!: Record<string, unknown> | null;

  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  orderedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  receivedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  unitCost!: string;

  @ApiProperty({ type: () => ProductReferenceResponseDto })
  product!: ProductReferenceResponseDto;
}

export class PurchaseOrderDetailItemResponseDto {
  @ApiProperty({ type: 'object', nullable: true, additionalProperties: true, description: 'Original package code, baseCode, basePerUnit, wholeOnly, orderedQuantity and unitCost' })
  packageSnapshot!: Record<string, unknown> | null;

  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  orderedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  receivedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  unitCost!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  remainingQuantity!: string;

  @ApiProperty({ type: () => ProductReferenceResponseDto })
  product!: ProductReferenceResponseDto;
}

export class PurchaseReceiptSummaryResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: () => ActorReferenceResponseDto, nullable: true })
  receivedBy!: ActorReferenceResponseDto | null;
}

export class PurchaseOrderDetailResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  number!: string;

  @ApiProperty({ type: String })
  currency!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ enum: PurchaseOrderStatus, enumName: 'PurchaseOrderStatus' })
  status!: PurchaseOrderStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  submittedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  receivedAt!: string | null;

  @ApiProperty({ type: () => ActiveNamedEntityResponseDto })
  supplier!: ActiveNamedEntityResponseDto;

  @ApiProperty({ type: () => ActiveNamedEntityResponseDto })
  warehouse!: ActiveNamedEntityResponseDto;

  @ApiProperty({ type: () => PurchaseOrderDetailItemResponseDto, isArray: true })
  items!: PurchaseOrderDetailItemResponseDto[];

  @ApiProperty({ type: () => PurchaseReceiptSummaryResponseDto, isArray: true })
  receipts!: PurchaseReceiptSummaryResponseDto[];
}

export class PurchaseOrderCreatedResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  number!: string;

  @ApiProperty({ enum: PurchaseOrderStatus, enumName: 'PurchaseOrderStatus' })
  status!: PurchaseOrderStatus;

  @ApiProperty({ type: String })
  currency!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class PurchaseOrderRecordResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  number!: string;

  @ApiProperty({ type: String })
  currency!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ enum: PurchaseOrderStatus, enumName: 'PurchaseOrderStatus' })
  status!: PurchaseOrderStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  submittedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  receivedAt!: string | null;

  @ApiProperty({ type: String, format: 'uuid' })
  organizationId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  supplierId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  createdById!: string | null;
}

export class PurchaseOrderReceivedResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  receiptId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  purchaseOrderId!: string;

  @ApiProperty({ type: String })
  purchaseOrderNumber!: string;

  @ApiProperty({ enum: PurchaseOrderStatus, enumName: 'PurchaseOrderStatus' })
  status!: PurchaseOrderStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class SalesOrderListResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  number!: string;

  @ApiProperty({ type: String })
  currency!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ enum: SalesOrderStatus, enumName: 'SalesOrderStatus' })
  status!: SalesOrderStatus;

  @ApiProperty({ type: String })
  customerNameSnapshot!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  confirmedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  fulfilledAt!: string | null;

  @ApiProperty({ type: () => NamedEntityResponseDto })
  customer!: NamedEntityResponseDto;

  @ApiProperty({ type: () => NamedEntityResponseDto })
  warehouse!: NamedEntityResponseDto;

  @ApiProperty({ type: () => SalesOrderCountResponseDto })
  _count!: SalesOrderCountResponseDto;
}

export class SalesOrderItemResponseDto {
  @ApiProperty({ type: 'object', nullable: true, additionalProperties: true, description: 'Original package, conversion, quantity and package price' })
  packageSnapshot!: Record<string, unknown> | null;

  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  orderedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reservedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  fulfilledQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  unitPrice!: string;

  @ApiProperty({ type: () => ProductReferenceResponseDto })
  product!: ProductReferenceResponseDto;
}

export class SalesOrderDetailItemResponseDto {
  @ApiProperty({ type: 'object', nullable: true, additionalProperties: true, description: 'Original package, conversion, quantity and package price' })
  packageSnapshot!: Record<string, unknown> | null;

  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  productId!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  orderedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  reservedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  fulfilledQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  unitPrice!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  remainingToReserve!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  remainingToFulfill!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  warehouseOnHandQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  warehouseReservedQuantity!: string;

  @ApiProperty({ type: String, description: 'Decimal serialized as a string' })
  warehouseAvailableQuantity!: string;

  @ApiProperty({ type: () => ProductReferenceResponseDto })
  product!: ProductReferenceResponseDto;
}

export class SalesFulfillmentSummaryResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: () => ActorReferenceResponseDto, nullable: true })
  fulfilledBy!: ActorReferenceResponseDto | null;
}

export class SalesOrderDetailResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  number!: string;

  @ApiProperty({ type: String })
  currency!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ enum: SalesOrderStatus, enumName: 'SalesOrderStatus' })
  status!: SalesOrderStatus;

  @ApiProperty({ type: String })
  customerNameSnapshot!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  confirmedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  fulfilledAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  shippingAddressSnapshot!: string | null;

  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;

  @ApiProperty({ type: () => ActiveNamedEntityResponseDto })
  customer!: ActiveNamedEntityResponseDto;

  @ApiProperty({ type: () => ActiveNamedEntityResponseDto })
  warehouse!: ActiveNamedEntityResponseDto;

  @ApiProperty({ type: () => SalesOrderDetailItemResponseDto, isArray: true })
  items!: SalesOrderDetailItemResponseDto[];

  @ApiProperty({ type: () => SalesFulfillmentSummaryResponseDto, isArray: true })
  fulfillments!: SalesFulfillmentSummaryResponseDto[];
}

export class SalesOrderCreatedResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  number!: string;

  @ApiProperty({ enum: SalesOrderStatus, enumName: 'SalesOrderStatus' })
  status!: SalesOrderStatus;

  @ApiProperty({ type: String })
  currency!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class SalesOrderRecordResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  number!: string;

  @ApiProperty({ type: String })
  currency!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ enum: SalesOrderStatus, enumName: 'SalesOrderStatus' })
  status!: SalesOrderStatus;

  @ApiProperty({ type: String })
  customerNameSnapshot!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  confirmedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  fulfilledAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  shippingAddressSnapshot!: string | null;

  @ApiProperty({ type: String, format: 'uuid' })
  organizationId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  customerId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  createdById!: string | null;
}

export class SalesOrderReservedResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  salesOrderId!: string;

  @ApiProperty({ enum: SalesOrderStatus, enumName: 'SalesOrderStatus' })
  status!: SalesOrderStatus;
}

export class SalesOrderFulfilledResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  fulfillmentId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  salesOrderId!: string;

  @ApiProperty({ type: String })
  salesOrderNumber!: string;

  @ApiProperty({ enum: SalesOrderStatus, enumName: 'SalesOrderStatus' })
  status!: SalesOrderStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class SupplierCountResponseDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  purchaseOrders!: number;
}

export class CustomerCountResponseDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  salesOrders!: number;
}

export class SupplierListResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  contactName!: string | null;

  @ApiProperty({ type: String, format: 'email', nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: Boolean })
  isActive!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  address!: string | null;

  @ApiProperty({ type: () => SupplierCountResponseDto })
  _count!: SupplierCountResponseDto;
}

export class SupplierRecordResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  contactName!: string | null;

  @ApiProperty({ type: String, format: 'email', nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: Boolean })
  isActive!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  address!: string | null;

  @ApiProperty({ type: String, format: 'uuid' })
  organizationId!: string;
}

export class CustomerListResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  contactName!: string | null;

  @ApiProperty({ type: String, format: 'email', nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: Boolean })
  isActive!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  shippingAddress!: string | null;

  @ApiProperty({ type: () => CustomerCountResponseDto })
  _count!: CustomerCountResponseDto;
}

export class CustomerRecordResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  contactName!: string | null;

  @ApiProperty({ type: String, format: 'email', nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: Boolean })
  isActive!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  shippingAddress!: string | null;

  @ApiProperty({ type: String, format: 'uuid' })
  organizationId!: string;
}
