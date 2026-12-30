import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsString, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

export const allowedScopes = ['inventory:read', 'products:read', 'warehouses:read'];

export class CreateIntegrationKeyDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @IsString() @Length(1, 100) @Matches(/\S/)
  name!: string;

  @ApiProperty({ enum: allowedScopes, isArray: true, minItems: 1, maxItems: 3, uniqueItems: true })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ArrayUnique() @IsIn(allowedScopes, { each: true })
  scopes!: string[];

  @ApiPropertyOptional({ minimum: 1, maximum: 365, default: 90 })
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(1) @Max(365)
  expiresInDays?: number;
}

export class IntegrationKeyQueryDto {
  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 1000000 })
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(1000000)
  offset?: number;
}

export class IntegrationKeyViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() prefix!: string;
  @ApiProperty({ type: [String] }) scopes!: string[];
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) expiresAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) revokedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) lastUsedAt!: Date | null;
}
export class CreatedIntegrationKeyDto extends IntegrationKeyViewDto {
  @ApiProperty({ description: 'Returned only at creation. Store securely.' }) secret!: string;
}
export class IntegrationKeyPageDto {
  @ApiProperty({ type: [IntegrationKeyViewDto] }) items!: IntegrationKeyViewDto[];
  @ApiProperty() hasMore!: boolean;
  @ApiProperty() limit!: number;
  @ApiProperty() offset!: number;
}

export class RotateIntegrationKeyDto {
  @ApiProperty({ description: 'Current public prefix, used to reject stale rotations' })
  @IsString() @Length(27, 27) @Matches(/^wh_[a-f0-9]{24}$/)
  expectedPrefix!: string;
}

export class ChangeIntegrationScopesDto extends RotateIntegrationKeyDto {
  @ApiProperty({ enum: allowedScopes, isArray: true, minItems: 1, maxItems: 3, uniqueItems: true })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ArrayUnique() @IsIn(allowedScopes, { each: true })
  expectedScopes!: string[];

  @ApiProperty({ enum: allowedScopes, isArray: true, minItems: 1, maxItems: 3, uniqueItems: true })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ArrayUnique() @IsIn(allowedScopes, { each: true })
  scopes!: string[];
}
