import { ArrayMaxSize, ArrayUnique, MinLength, ArrayMinSize, IsArray, MaxLength, IsString, IsUUID, Matches, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WarehouseLocationKind } from '../../generated/prisma/client.js';
import { UNSIGNED_STOCK_DECIMAL_PATTERN } from '../../inventory/dto/decimal-patterns.js';

export class MoveSalesAllocationDto {
  @ApiPropertyOptional({ example: 'CASE', description: 'Quantity in packages. Omit for base units.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{0,15}$/)
  packageCode?: string;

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

  @ApiPropertyOptional({ type: [String], minItems: 1, maxItems: 100, description: 'Exact case-sensitive serial numbers' })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(128, { each: true })
  serialNumbers?: string[];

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
