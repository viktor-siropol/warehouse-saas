import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class PublicPageQuery {
  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 1000000 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000000)
  offset?: number;
}

export class PublicStockQuery extends PublicPageQuery {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID()
  warehouseId?: string;

  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID()
  productId?: string;
}

export class PublicProductView {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() name!: string;
  @ApiProperty() isActive!: boolean;
}

export class PublicWarehouseView {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty() isActive!: boolean;
}

export class PublicStockView {
  @ApiProperty({ format: 'uuid' }) warehouseId!: string;
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ description: 'Physical quantity in base units, decimal string' }) quantity!: string;
  @ApiProperty() reservedQuantity!: string;
  @ApiProperty({ description: 'Physical minus reserved. Includes unreserved expired and recalled stock.' })
  unreservedQuantity!: string;
}

class PublicPageInfo {
  @ApiProperty() limit!: number;
  @ApiProperty() offset!: number;
  @ApiProperty() hasMore!: boolean;
}
export class PublicProductPage extends PublicPageInfo {
  @ApiProperty({ type: [PublicProductView] }) items!: PublicProductView[];
}
export class PublicWarehousePage extends PublicPageInfo {
  @ApiProperty({ type: [PublicWarehouseView] }) items!: PublicWarehouseView[];
}
export class PublicStockPage extends PublicPageInfo {
  @ApiProperty({ type: [PublicStockView] }) items!: PublicStockView[];
}
