import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsString, Matches, MaxLength } from 'class-validator';
import { WarehouseLocationKind } from '../../generated/prisma/client.js';

export class RenameWarehouseLocationDto {
  @ApiProperty({ type: String, maxLength: 120 })
  @IsString()
  @MaxLength(120)
  @Matches(/\S/)
  name!: string;
}

export class CreateWarehouseLocationDto extends RenameWarehouseLocationDto {
  @ApiProperty({ type: String, maxLength: 64, example: 'A-01' })
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
  code!: string;

  @ApiProperty({ enum: WarehouseLocationKind, enumName: 'WarehouseLocationKind' })
  @IsEnum(WarehouseLocationKind)
  kind!: WarehouseLocationKind;
}

export class SetWarehouseLocationStatusDto {
  @ApiProperty({ type: Boolean })
  @IsBoolean()
  isActive!: boolean;
}

export class WarehouseLocationResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  warehouseId!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  name!: string;

  @ApiProperty({ enum: WarehouseLocationKind, enumName: 'WarehouseLocationKind' })
  kind!: WarehouseLocationKind;

  @ApiProperty({ type: Boolean })
  isActive!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}
