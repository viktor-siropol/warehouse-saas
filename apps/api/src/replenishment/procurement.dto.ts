import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class ProcurementQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional() @IsUUID() warehouseId?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional() @IsUUID() productId?: string;
  @ApiPropertyOptional({ type: String, enum: ['needed', 'all'], default: 'needed' })
  @IsOptional() @IsIn(['needed', 'all']) mode?: 'needed' | 'all';
  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 2147483647 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(2147483647) offset?: number;
}

export class ProcurementLineDto {
  @ApiProperty() warehouseId!: string;
  @ApiProperty() warehouseCode!: string;
  @ApiProperty() productId!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() productName!: string;
  @ApiProperty() version!: number;
  @ApiProperty() quantity!: string;
  @ApiProperty() reservedQuantity!: string;
  @ApiProperty({ description: 'Unreserved units in recalled or expired lots' }) excluded!: string;
  @ApiProperty() available!: string;
  @ApiProperty({ description: 'All unreceived confirmed units, delivery dates unavailable' }) incoming!: string;
  @ApiProperty() projected!: string;
  @ApiProperty() reorderPoint!: string;
  @ApiProperty() threshold!: string;
  @ApiProperty() targetStock!: string;
  @ApiProperty({ type: String, nullable: true }) packageCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) basePerUnit!: string | null;
  @ApiProperty({ type: String, nullable: true }) packageCount!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Base units; null requires review' })
  suggestedQuantity!: string | null;
  @ApiProperty({ type: String, enum: ['REORDER', 'SUFFICIENT', 'PACKAGE_UNAVAILABLE', 'REVIEW'] })
  reason!: 'REORDER' | 'SUFFICIENT' | 'PACKAGE_UNAVAILABLE' | 'REVIEW';
}

export class ProcurementPageDto {
  @ApiProperty({ type: [ProcurementLineDto] }) items!: ProcurementLineDto[];
  @ApiProperty() hasMore!: boolean;
  @ApiProperty() limit!: number;
  @ApiProperty() offset!: number;
  @ApiProperty() incomingBasis!: string;
}
