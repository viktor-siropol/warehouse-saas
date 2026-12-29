import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

import {
  ArrayMaxSize,
  ArrayUnique,
  MinLength,
  MaxLength,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  ValidateIf,
  IsString,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';

import { UNSIGNED_STOCK_DECIMAL_PATTERN } from '../../inventory/dto/decimal-patterns.js';

export class ReserveSalesOrderLineDto {
  @ApiPropertyOptional({ example: 'CASE', description: 'Quantity in packages. Omit for base units.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{0,15}$/)
  packageCode?: string;

  @IsUUID()
  salesOrderItemId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  lotId?: string;

  @ApiPropertyOptional({ type: Boolean, description: 'Reserve named stock by earliest expiry in physical storage' })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  fefo?: boolean;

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

export class ReserveSalesOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({
    each: true,
  })
  @Type(() => ReserveSalesOrderLineDto)
  items!: ReserveSalesOrderLineDto[];
}
