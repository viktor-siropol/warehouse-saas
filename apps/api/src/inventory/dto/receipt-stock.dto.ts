import { ApiPropertyOptional } from '@nestjs/swagger';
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
} from 'class-validator';

import { UNSIGNED_STOCK_DECIMAL_PATTERN } from './decimal-patterns.js';

export class ReceiptStockDto {
  @ApiPropertyOptional({ example: 'CASE', description: 'When present, quantity is in this package. Omit for base units.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{0,15}$/)
  packageCode?: string;

  @IsUUID()
  productId!: string;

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

  @IsString()
  @Matches(UNSIGNED_STOCK_DECIMAL_PATTERN, {
    message:
      'quantity must be a decimal with up to 15 integer digits and 3 decimal places',
  })
  quantity!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
