import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  ValidateIf,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { UNSIGNED_STOCK_DECIMAL_PATTERN } from '../../inventory/dto/decimal-patterns.js';

export class ReceivePurchaseOrderLineDto {
  @ApiPropertyOptional({ example: 'CASE', description: 'When present, quantity is in this package. Omit for base units.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{0,15}$/)
  packageCode?: string;

  @IsUUID()
  purchaseOrderItemId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  lotId?: string;

  @ApiPropertyOptional({ type: [String], minItems: 1, maxItems: 100,
    description: 'One case-sensitive serial number per whole unit; whitespace at the ends is trimmed' })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(128, { each: true })
  serialNumbers?: string[];

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  receivingLocationId?: string;

  @IsString()
  @Matches(UNSIGNED_STOCK_DECIMAL_PATTERN)
  quantity!: string;
}

export class ReceivePurchaseOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({
    each: true,
  })
  @Type(() => ReceivePurchaseOrderLineDto)
  items!: ReceivePurchaseOrderLineDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
