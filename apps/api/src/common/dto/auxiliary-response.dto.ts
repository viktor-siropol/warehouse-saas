import { ApiProperty } from '@nestjs/swagger';

import { StockMovementType, PurchaseOrderStatus, SalesOrderStatus, NotificationKind, OutboxEventStatus, DataJobType, DataJobStatus } from '../../generated/prisma/client.js';
import { ActorReferenceResponseDto, NamedEntityResponseDto, ProductReferenceResponseDto } from './business-response.dto.js';

export class DatabaseHealthResponseDto {
  @ApiProperty({ type: String, enum: ['ok'] })
  status!: 'ok';

  @ApiProperty({ type: String, enum: ['connected'] })
  database!: 'connected';

  @ApiProperty({ type: 'integer' })
  users!: number;
}

export class LivenessResponseDto {
  @ApiProperty({ type: String, enum: ['ok'] })
  status!: 'ok';

  @ApiProperty({ type: String, enum: ['warehouse-api'] })
  service!: 'warehouse-api';

  @ApiProperty({ type: 'integer' })
  uptimeSeconds!: number;
}

export class ReadinessChecksResponseDto {
  @ApiProperty({ type: String, enum: ['up'] })
  database!: 'up';
}

export class ReadinessResponseDto {
  @ApiProperty({ type: String, enum: ['ok'] })
  status!: 'ok';

  @ApiProperty({ type: () => ReadinessChecksResponseDto })
  checks!: ReadinessChecksResponseDto;
}

export class DashboardCatalogResponseDto {
  @ApiProperty({ type: 'integer' })
  activeProducts!: number;

  @ApiProperty({ type: 'integer' })
  activeWarehouses!: number;
}

export class DashboardInventoryResponseDto {
  @ApiProperty({ type: String })
  onHand!: string;

  @ApiProperty({ type: String })
  reserved!: string;

  @ApiProperty({ type: String })
  available!: string;

  @ApiProperty({ type: 'integer' })
  inventoryPositions!: number;

  @ApiProperty({ type: 'integer' })
  lowStockPositions!: number;
}

export class DashboardOrdersResponseDto {
  @ApiProperty({ type: 'integer' })
  openPurchaseOrders!: number;

  @ApiProperty({ type: 'integer' })
  openSalesOrders!: number;
}

export class DashboardMovementResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: StockMovementType, enumName: 'StockMovementType' })
  type!: StockMovementType;

  @ApiProperty({ type: String })
  delta!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: () => ProductReferenceResponseDto })
  product!: ProductReferenceResponseDto;

  @ApiProperty({ type: () => NamedEntityResponseDto })
  warehouse!: NamedEntityResponseDto;
}

export class DashboardAuditResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  action!: string;

  @ApiProperty({ type: String })
  entityType!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  entityId!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: () => ActorReferenceResponseDto, nullable: true })
  actorUser!: ActorReferenceResponseDto | null;
}

export class DashboardResponseDto {
  @ApiProperty({ type: () => DashboardCatalogResponseDto })
  catalog!: DashboardCatalogResponseDto;

  @ApiProperty({ type: () => DashboardInventoryResponseDto })
  inventory!: DashboardInventoryResponseDto;

  @ApiProperty({ type: () => DashboardOrdersResponseDto })
  orders!: DashboardOrdersResponseDto;

  @ApiProperty({ type: () => DashboardMovementResponseDto, isArray: true })
  recentMovements!: DashboardMovementResponseDto[];

  @ApiProperty({ type: () => DashboardAuditResponseDto, isArray: true })
  recentAudit!: DashboardAuditResponseDto[];
}

export class InventoryWarehouseReportResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;

  @ApiProperty({ type: String })
  warehouseCode!: string;

  @ApiProperty({ type: String })
  warehouseName!: string;

  @ApiProperty({ type: 'integer' })
  productPositions!: number;

  @ApiProperty({ type: 'integer' })
  lowStockPositions!: number;

  @ApiProperty({ type: String })
  onHand!: string;

  @ApiProperty({ type: String })
  reserved!: string;

  @ApiProperty({ type: String })
  available!: string;
}

export class MovementSummaryResponseDto {
  @ApiProperty({ type: String, format: 'date' })
  date!: string;

  @ApiProperty({ type: String })
  inbound!: string;

  @ApiProperty({ type: String })
  outbound!: string;

  @ApiProperty({ type: 'integer' })
  movementCount!: number;
}

export class PurchaseStatusCountResponseDto {
  @ApiProperty({ enum: PurchaseOrderStatus, enumName: 'PurchaseOrderStatus' })
  status!: PurchaseOrderStatus;

  @ApiProperty({ type: 'integer' })
  count!: number;
}

export class SalesStatusCountResponseDto {
  @ApiProperty({ enum: SalesOrderStatus, enumName: 'SalesOrderStatus' })
  status!: SalesOrderStatus;

  @ApiProperty({ type: 'integer' })
  count!: number;
}

export class OrderStatusSummaryResponseDto {
  @ApiProperty({ type: () => PurchaseStatusCountResponseDto, isArray: true })
  purchaseOrders!: PurchaseStatusCountResponseDto[];

  @ApiProperty({ type: () => SalesStatusCountResponseDto, isArray: true })
  salesOrders!: SalesStatusCountResponseDto[];
}

export class AuditLogResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  action!: string;

  @ApiProperty({ type: String })
  entityType!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  entityId!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: () => ActorReferenceResponseDto, nullable: true })
  actorUser!: ActorReferenceResponseDto | null;

  @ApiProperty({ anyOf: [{ type: 'object', additionalProperties: true, nullable: true }, { type: 'array', items: {} }, { type: 'string' }, { type: 'number' }, { type: 'boolean' }] })
  metadata!: unknown;
}

export class AuditLogPageResponseDto {
  @ApiProperty({ type: () => AuditLogResponseDto, isArray: true })
  items!: AuditLogResponseDto[];

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class NotificationEventResponseDto {
  @ApiProperty({ type: String })
  eventType!: string;

  @ApiProperty({ type: String })
  aggregateType!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  aggregateId!: string | null;
}

export class NotificationRecordResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: NotificationKind, enumName: 'NotificationKind' })
  kind!: NotificationKind;

  @ApiProperty({ type: String })
  title!: string;

  @ApiProperty({ type: String })
  message!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  outboxEventId!: string;
}

export class NotificationItemResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: NotificationKind, enumName: 'NotificationKind' })
  kind!: NotificationKind;

  @ApiProperty({ type: String })
  title!: string;

  @ApiProperty({ type: String })
  message!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  outboxEventId!: string;

  @ApiProperty({ type: () => NotificationEventResponseDto })
  outboxEvent!: NotificationEventResponseDto;
}

export class NotificationPageResponseDto {
  @ApiProperty({ type: () => NotificationItemResponseDto, isArray: true })
  items!: NotificationItemResponseDto[];

  @ApiProperty({ type: 'integer' })
  unreadCount!: number;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class NotificationMarkAllResponseDto {
  @ApiProperty({ type: 'integer' })
  updatedCount!: number;
}

export class OutboxJobResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  eventType!: string;

  @ApiProperty({ type: String })
  aggregateType!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  aggregateId!: string | null;

  @ApiProperty({ enum: OutboxEventStatus, enumName: 'OutboxEventStatus' })
  status!: OutboxEventStatus;

  @ApiProperty({ type: 'integer' })
  attempts!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  availableAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lockedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lockedBy!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  processedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastError!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

export class OutboxJobDetailResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  eventType!: string;

  @ApiProperty({ type: String })
  aggregateType!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  aggregateId!: string | null;

  @ApiProperty({ enum: OutboxEventStatus, enumName: 'OutboxEventStatus' })
  status!: OutboxEventStatus;

  @ApiProperty({ type: 'integer' })
  attempts!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  availableAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lockedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lockedBy!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  processedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastError!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ anyOf: [{ type: 'object', additionalProperties: true, nullable: true }, { type: 'array', items: {} }, { type: 'string' }, { type: 'number' }, { type: 'boolean' }] })
  payload!: unknown;
}

export class OutboxStatusCountResponseDto {
  @ApiProperty({ enum: OutboxEventStatus, enumName: 'OutboxEventStatus' })
  status!: OutboxEventStatus;

  @ApiProperty({ type: 'integer' })
  count!: number;
}

export class OutboxJobPageResponseDto {
  @ApiProperty({ type: () => OutboxJobResponseDto, isArray: true })
  items!: OutboxJobResponseDto[];

  @ApiProperty({ type: () => OutboxStatusCountResponseDto, isArray: true })
  statusCounts!: OutboxStatusCountResponseDto[];

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class DataJobCreatedResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: DataJobType, enumName: 'DataJobType' })
  type!: DataJobType;

  @ApiProperty({ enum: DataJobStatus, enumName: 'DataJobStatus' })
  status!: DataJobStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class DataJobImportCreatedResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: DataJobType, enumName: 'DataJobType' })
  type!: DataJobType;

  @ApiProperty({ enum: DataJobStatus, enumName: 'DataJobStatus' })
  status!: DataJobStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true })
  inputFileName!: string | null;
}

export class DataJobCountResponseDto {
  @ApiProperty({ type: 'integer' })
  errors!: number;
}

export class DataJobListItemResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: DataJobType, enumName: 'DataJobType' })
  type!: DataJobType;

  @ApiProperty({ enum: DataJobStatus, enumName: 'DataJobStatus' })
  status!: DataJobStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true })
  inputFileName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  outputFileName!: string | null;

  @ApiProperty({ type: 'integer' })
  totalRows!: number;

  @ApiProperty({ type: 'integer' })
  processedRows!: number;

  @ApiProperty({ type: 'integer' })
  successfulRows!: number;

  @ApiProperty({ type: 'integer' })
  failedRows!: number;

  @ApiProperty({ type: 'integer' })
  attempts!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  completedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastError!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: () => ActorReferenceResponseDto })
  createdBy!: ActorReferenceResponseDto;

  @ApiProperty({ type: () => DataJobCountResponseDto })
  _count!: DataJobCountResponseDto;
}

export class DataJobErrorResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'integer' })
  rowNumber!: number;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  message!: string;

  @ApiProperty({ anyOf: [{ type: 'object', additionalProperties: true, nullable: true }, { type: 'array', items: {} }, { type: 'string' }, { type: 'number' }, { type: 'boolean' }] })
  rowData!: unknown;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class DataJobDetailResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: DataJobType, enumName: 'DataJobType' })
  type!: DataJobType;

  @ApiProperty({ enum: DataJobStatus, enumName: 'DataJobStatus' })
  status!: DataJobStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true })
  inputFileName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  outputFileName!: string | null;

  @ApiProperty({ type: 'integer' })
  totalRows!: number;

  @ApiProperty({ type: 'integer' })
  processedRows!: number;

  @ApiProperty({ type: 'integer' })
  successfulRows!: number;

  @ApiProperty({ type: 'integer' })
  failedRows!: number;

  @ApiProperty({ type: 'integer' })
  attempts!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  completedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastError!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: () => ActorReferenceResponseDto })
  createdBy!: ActorReferenceResponseDto;

  @ApiProperty({ type: String, nullable: true })
  outputText!: string | null;

  @ApiProperty({ type: () => DataJobErrorResponseDto, isArray: true })
  errors!: DataJobErrorResponseDto[];
}

export class DataJobPageResponseDto {
  @ApiProperty({ type: () => DataJobListItemResponseDto, isArray: true })
  items!: DataJobListItemResponseDto[];

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class ProductImportTemplateResponseDto {
  @ApiProperty({ type: String })
  fileName!: string;

  @ApiProperty({ type: String })
  csv!: string;
}

export class OperationsOutboxCountsResponseDto {
  @ApiProperty({ type: 'integer' })
  PENDING!: number;

  @ApiProperty({ type: 'integer' })
  PROCESSING!: number;

  @ApiProperty({ type: 'integer' })
  PROCESSED!: number;

  @ApiProperty({ type: 'integer' })
  DEAD_LETTER!: number;
}

export class OperationsDataJobCountsResponseDto {
  @ApiProperty({ type: 'integer' })
  PENDING!: number;

  @ApiProperty({ type: 'integer' })
  PROCESSING!: number;

  @ApiProperty({ type: 'integer' })
  SUCCEEDED!: number;

  @ApiProperty({ type: 'integer' })
  PARTIALLY_SUCCEEDED!: number;

  @ApiProperty({ type: 'integer' })
  FAILED!: number;
}

export class OperationsOutboxResponseDto {
  @ApiProperty({ type: () => OperationsOutboxCountsResponseDto })
  counts!: OperationsOutboxCountsResponseDto;

  @ApiProperty({ type: 'integer' })
  staleProcessing!: number;

  @ApiProperty({ type: 'integer', nullable: true })
  oldestPendingAgeSeconds!: number | null;
}

export class OperationsDataJobsResponseDto {
  @ApiProperty({ type: () => OperationsDataJobCountsResponseDto })
  counts!: OperationsDataJobCountsResponseDto;

  @ApiProperty({ type: 'integer' })
  staleProcessing!: number;

  @ApiProperty({ type: 'integer', nullable: true })
  oldestPendingAgeSeconds!: number | null;
}

export class OperationsHealthResponseDto {
  @ApiProperty({ type: String, enum: ['ok', 'degraded'] })
  status!: 'ok' | 'degraded';

  @ApiProperty({ type: String, format: 'date-time' })
  generatedAt!: string;

  @ApiProperty({ type: String, isArray: true })
  warnings!: string[];

  @ApiProperty({ type: () => OperationsOutboxResponseDto })
  outbox!: OperationsOutboxResponseDto;

  @ApiProperty({ type: () => OperationsDataJobsResponseDto })
  dataJobs!: OperationsDataJobsResponseDto;
}
