import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

const decimal = /^(0|[1-9][0-9]{0,14})(\.[0-9]{1,3})?$/;
const code = /^[A-Z][A-Z0-9_]{0,15}$/;

export class SavePolicyDto {
  @ApiProperty({ minimum: 0, maximum: 2147483646, description: '0 for creation, current version for replacement' })
  @IsInt() @Min(0) @Max(2147483646) version!: number;

  @ApiProperty({ pattern: decimal.source, description: 'Zero disables suggestions' })
  @IsString() @Matches(decimal) reorderPoint!: string;

  @ApiProperty({ pattern: decimal.source })
  @IsString() @Matches(decimal) safetyStock!: string;

  @ApiProperty({ pattern: decimal.source })
  @IsString() @Matches(decimal) dailyDemand!: string;

  @ApiProperty({ minimum: 0, maximum: 2147483647 })
  @IsInt() @Min(0) @Max(2147483647) leadTimeDays!: number;

  @ApiProperty({ pattern: decimal.source })
  @IsString() @Matches(decimal) targetStock!: string;

  @ApiPropertyOptional({ type: String, nullable: true, pattern: code.source, description: 'Omit or pass null to clear packaging' })
  @IsOptional() @IsString() @Matches(code) packageCode?: string | null;
}

export class PolicyViewDto {
  @ApiProperty() warehouseId!: string;
  @ApiProperty() productId!: string;
  @ApiProperty() version!: number;
  @ApiProperty() reorderPoint!: string;
  @ApiProperty() safetyStock!: string;
  @ApiProperty() dailyDemand!: string;
  @ApiProperty() leadTimeDays!: number;
  @ApiProperty() targetStock!: string;
  @ApiProperty({ type: String, nullable: true }) packageCode!: string | null;
}
