import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsUUID, Matches, ValidateIf } from 'class-validator';
import { WarehouseLocationKind } from '../../generated/prisma/client.js';
import { UNSIGNED_STOCK_DECIMAL_PATTERN } from '../../inventory/dto/decimal-patterns.js';

export class MoveSalesAllocationDto {
  @IsUUID()
  salesOrderItemId!: string;

  @IsUUID()
  fromLocationId!: string;

  @IsUUID()
  toLocationId!: string;

  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  lotId?: string;

  @IsString()
  @Matches(UNSIGNED_STOCK_DECIMAL_PATTERN)
  quantity!: string;
}

export class SalesLotAllocationDto {
  @ApiProperty({ format: 'uuid' })
  lotId!: string;
  @ApiProperty({ type: String })
  quantity!: string;
}

export class SalesAllocationDto {
  @ApiProperty({ format: 'uuid' })
  salesOrderItemId!: string;
  @ApiProperty({ format: 'uuid' })
  warehouseId!: string;
  @ApiProperty({ format: 'uuid' })
  productId!: string;
  @ApiProperty({ format: 'uuid' })
  locationId!: string;
  @ApiProperty()
  locationCode!: string;
  @ApiProperty({ enum: WarehouseLocationKind, enumName: 'WarehouseLocationKind' })
  locationKind!: WarehouseLocationKind;
  @ApiProperty({ type: String })
  quantity!: string;
  @ApiPropertyOptional({ type: [SalesLotAllocationDto] })
  lots?: SalesLotAllocationDto[];
}

export class SalesAllocationMoveResponseDto {
  @ApiProperty({ format: 'uuid' })
  salesOrderItemId!: string;
  @ApiProperty({ format: 'uuid' })
  fromLocationId!: string;
  @ApiProperty({ format: 'uuid' })
  toLocationId!: string;
  @ApiProperty({ type: String })
  quantity!: string;
  @ApiPropertyOptional({ type: [SalesLotAllocationDto] })
  lots?: SalesLotAllocationDto[];
}
