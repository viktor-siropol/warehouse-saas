import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsUUID, Matches, ValidateIf } from 'class-validator';

import { UNSIGNED_STOCK_DECIMAL_PATTERN } from '../../inventory/dto/decimal-patterns.js';

import { UNSIGNED_MONEY_DECIMAL_PATTERN } from './money-patterns.js';

export class AddPurchaseOrderItemDto {
  @ApiPropertyOptional({ example: 'CASE', description: 'When present, orderedQuantity and unitCost are per package' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{0,15}$/)
  packageCode?: string;

  @IsUUID()
  productId!: string;

  @IsString()
  @Matches(UNSIGNED_STOCK_DECIMAL_PATTERN)
  orderedQuantity!: string;

  @IsString()
  @Matches(UNSIGNED_MONEY_DECIMAL_PATTERN)
  unitCost!: string;
}
