import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsString, IsUUID, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { UNSIGNED_MONEY_DECIMAL_PATTERN } from '../purchase-orders/dto/money-patterns.js';

const amount = /^(0|[1-9][0-9]{0,14})(\.[0-9]{1,3})?$/;

export class SuggestedItemDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() productId!: string;
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) @Max(2147483647) version!: number;
  @ApiProperty({ description: 'Current suggestion in base units', pattern: amount.source })
  @IsString() @Matches(amount) suggestedQuantity!: string;
  @ApiProperty({ description: 'Cost per selected package, otherwise per base unit', pattern: UNSIGNED_MONEY_DECIMAL_PATTERN.source })
  @IsString() @Matches(UNSIGNED_MONEY_DECIMAL_PATTERN) unitCost!: string;
  @ApiPropertyOptional({ type: String, nullable: true })
  @ValidateIf((_, v) => v != null) @IsString() @Matches(/^[A-Z][A-Z0-9_]{0,15}$/)
  packageCode?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, pattern: amount.source })
  @ValidateIf((_, v) => v != null) @IsString() @Matches(amount)
  basePerUnit?: string | null;
}

export class SuggestedDraftDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() warehouseId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() supplierId!: string;
  @ApiProperty({ example: 'PLN' }) @IsString() @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @ApiProperty({ type: [SuggestedItemDto], minItems: 1, maxItems: 25 })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(25)
  @Type(() => SuggestedItemDto) @ValidateNested({ each: true }) items!: SuggestedItemDto[];
}

export class SuggestedDraftViewDto {
  @ApiProperty() id!: string;
  @ApiProperty() number!: string;
  @ApiProperty() status!: string;
  @ApiProperty() warehouseId!: string;
  @ApiProperty() supplierId!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() itemCount!: number;
}
