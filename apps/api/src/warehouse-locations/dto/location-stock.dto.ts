import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, MaxLength, IsString, IsUUID, Matches, ValidateIf } from 'class-validator';

export class TransferLocationStockDto {
  @ApiProperty({ type: String, format: 'uuid' })
  @IsUUID()
  fromLocationId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  @IsUUID()
  toLocationId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  @IsUUID()
  productId!: string;

  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  lotId?: string;

  @ApiPropertyOptional({ type: [String], minItems: 1, maxItems: 100,
    description: 'Exact serials, all in the specified lot (or without a lot); one per unit' })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(128, { each: true })
  serialNumbers?: string[];

  @ApiProperty({ type: String, example: '2.125' })
  @IsString()
  @Matches(/^\d{1,15}(?:\.\d{1,3})?$/)
  quantity!: string;
}

export class LocationStockBalanceDto {
  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  locationId!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  productId!: string;
  @ApiProperty({ type: String })
  quantity!: string;
  @ApiProperty({ type: String })
  reservedQuantity!: string;
  @ApiProperty({ type: String })
  availableQuantity!: string;
  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

export class LocationStockItemDto extends LocationStockBalanceDto {
  @ApiProperty({ type: String })
  sku!: string;
  @ApiProperty({ type: String })
  productName!: string;
}

export class LocationStockTransferResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  operationId!: string;
  @ApiProperty({ type: LocationStockBalanceDto })
  from!: LocationStockBalanceDto;
  @ApiProperty({ type: LocationStockBalanceDto })
  to!: LocationStockBalanceDto;
}
