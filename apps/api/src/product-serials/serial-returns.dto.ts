import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';
import { SerialReturnStatus } from '../generated/prisma/client.js';

export class AuthorizeSerialReturnDto {
  @ApiProperty({ type: String, format: 'uuid' })
  @IsUUID()
  shipmentEventId!: string;

  @ApiProperty({ type: String, minLength: 1, maxLength: 500 })
  @IsString()
  @Length(1, 500)
  reason!: string;
}

export class RestockSerialReturnDto {
  @ApiProperty({ type: String, format: 'uuid' })
  @IsUUID()
  locationId!: string;
}

export class SerialHistoryQueryDto {
  @ApiPropertyOptional({ type: Number, minimum: 0, maximum: 1000000, default: 0 })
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

export class SerialReturnResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  organizationId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  productId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  serialId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  shipmentEventId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  restockLocationId!: string | null;

  @ApiProperty({ type: String, maxLength: 500 })
  reason!: string;

  @ApiProperty({ enum: SerialReturnStatus })
  status!: SerialReturnStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  receivedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt!: string | null;
}

export class SerialHistoryEventDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  action!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  references!: Record<string, string>;
}
