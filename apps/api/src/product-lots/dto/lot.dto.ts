import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, ValidateIf } from 'class-validator';

export class CreateProductLotDto {
  @ApiProperty({ type: String, maxLength: 128, example: 'LOT-001' })
  @IsString()
  @MaxLength(128)
  @Matches(/\S/)
  @Matches(/^(?![\s\S]*\p{Cc})[\s\S]+$/u)
  code!: string;

  @ApiPropertyOptional({ type: String, format: 'date', example: '2028-06-30' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  expiryDate?: string;
}

export class ProductLotResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  organizationId!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  productId!: string;
  @ApiProperty({ type: String })
  code!: string;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  expiryDate!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  recalledAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

export class LotInventoryResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  locationId!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  productId!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  lotId!: string;
  @ApiProperty({ type: String })
  warehouseCode!: string;
  @ApiProperty({ type: String })
  locationCode!: string;
  @ApiProperty({ type: String })
  quantity!: string;
  @ApiProperty({ type: String })
  reservedQuantity!: string;
  @ApiProperty({ type: String })
  availableQuantity!: string;
  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

export class RecallProductLotDto {
  @ApiProperty({ type: String, maxLength: 500, example: 'Supplier quality alert' })
  @IsString()
  @MaxLength(500)
  @Matches(/\S/)
  reason!: string;
}

export class LotTraceEventDto {
  @ApiProperty({ type: String, format: 'uuid' })
  eventId!: string;
  @ApiProperty({ type: String })
  action!: string;
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
  @ApiProperty({ type: String, nullable: true })
  quantity!: string | null;
  @ApiProperty({ type: String, nullable: true })
  delta!: string | null;
  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;
  @ApiProperty({ type: String, nullable: true })
  warehouseId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  locationId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  fromWarehouseId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  toWarehouseId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  fromLocationId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  toLocationId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  stockMovementId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  operationId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  purchaseReceiptId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  purchaseOrderId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  purchaseOrderNumber!: string | null;
  @ApiProperty({ type: String, nullable: true })
  supplierId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  supplierName!: string | null;
  @ApiProperty({ type: String, nullable: true })
  salesOrderId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  salesOrderNumber!: string | null;
  @ApiProperty({ type: String, nullable: true })
  salesOrderItemId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  fulfillmentId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  customerId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  customerName!: string | null;
}

export class LotTraceAllocationDto {
  @ApiProperty({ type: String })
  salesOrderId!: string;
  @ApiProperty({ type: String })
  salesOrderNumber!: string;
  @ApiProperty({ type: String })
  salesOrderStatus!: string;
  @ApiProperty({ type: String })
  salesOrderItemId!: string;
  @ApiProperty({ type: String })
  customerId!: string;
  @ApiProperty({ type: String })
  customerName!: string;
  @ApiProperty({ type: String })
  warehouseId!: string;
  @ApiProperty({ type: String })
  locationId!: string;
  @ApiProperty({ type: String })
  locationCode!: string;
  @ApiProperty({ type: String })
  quantity!: string;
}

export class LotTraceResponseDto {
  @ApiProperty({ type: ProductLotResponseDto })
  lot!: ProductLotResponseDto;
  @ApiProperty({ type: [LotInventoryResponseDto] })
  inventory!: LotInventoryResponseDto[];
  @ApiProperty({ type: [LotTraceAllocationDto] })
  allocations!: LotTraceAllocationDto[];
  @ApiProperty({ type: [LotTraceEventDto] })
  events!: LotTraceEventDto[];
  @ApiProperty({ type: String })
  quantity!: string;
  @ApiProperty({ type: String })
  reservedQuantity!: string;
  @ApiProperty({ type: String })
  usableQuantity!: string;
  @ApiProperty({ type: Boolean })
  expired!: boolean;
}
