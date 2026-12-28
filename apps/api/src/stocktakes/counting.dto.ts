import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { StocktakeVersionDto } from './stocktakes.dto.js';
import { StocktakeStatus } from '../generated/prisma/client.js';

export class CountingQueryDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() productId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() locationId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() serialId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() lotId?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000000) offset?: number;
}

export class CountingVersionDto extends StocktakeVersionDto {
  @ApiProperty({ minimum: 0 }) @IsInt() @Min(0) @Max(2147483646) lineVersion!: number;
}

const quantity = /^(0|[1-9][0-9]{0,14})(\.[0-9]{1,3})?$/;
export class PhysicalCountDto extends CountingVersionDto {
  @ApiProperty({ example: '2.125', pattern: quantity.source }) @IsString() @Matches(quantity) countedQuantity!: string;
}

export class CountingLineDto {
  @ApiProperty() id!: string;
  @ApiProperty() productId!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() productName!: string;
  @ApiProperty() locationId!: string;
  @ApiProperty() locationCode!: string;
  @ApiProperty({ type: String, nullable: true }) lotId!: string | null;
  @ApiProperty({ type: String, nullable: true }) lotCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) serialId!: string | null;
  @ApiProperty({ type: String, nullable: true }) serialNumber!: string | null;
  @ApiProperty() expectedQuantity!: string;
  @ApiProperty({ type: String, nullable: true }) countedQuantity!: string | null;
  @ApiProperty({ type: String, nullable: true }) difference!: string | null;
  @ApiProperty({ type: String, nullable: true }) countedById!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) countedAt!: string | null;
  @ApiProperty() version!: number;
}

export class CountingResultDto {
  @ApiProperty() id!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ enum: StocktakeStatus }) status!: StocktakeStatus;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) submittedAt!: string | null;
}

export class CountingPageDto extends CountingResultDto {
  @ApiProperty() total!: number;
  @ApiProperty() remaining!: number;
  @ApiProperty() matched!: number;
  @ApiProperty({ type: [CountingLineDto] }) items!: CountingLineDto[];
}
