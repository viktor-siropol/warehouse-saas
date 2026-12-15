import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

import {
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
