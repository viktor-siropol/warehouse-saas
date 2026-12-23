import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { ProductSerialStatus } from '../generated/prisma/client.js';

export class ListProductSerialsDto {
  @ApiPropertyOptional({ type: String, maxLength: 128, description: 'Exact, case-sensitive serial number' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(128)
  serialNumber?: string;

  @ApiPropertyOptional({ type: Number, minimum: 0, default: 0, maximum: 1000000 })
  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000)
  offset?: number;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 200, default: 100 })
  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class ProductSerialResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  organizationId!: string;
  @ApiProperty({ type: String, format: 'uuid' })
  productId!: string;
  @ApiProperty({ type: String })
  serialNumber!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  lotId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  warehouseId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  locationId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  salesOrderItemId!: string | null;
  @ApiProperty({ enum: ProductSerialStatus })
  status!: ProductSerialStatus;
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}
