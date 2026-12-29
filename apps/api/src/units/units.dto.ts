import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsString, Matches, Max, Min } from 'class-validator';

const code = /^[A-Z][A-Z0-9_]{0,15}$/;
const decimal = /^(0|[1-9][0-9]{0,14})(\.[0-9]{1,3})?$/;

export class CreateUnitProfileDto {
  @ApiProperty({ example: 'EA', pattern: code.source })
  @IsString() @Matches(code) baseCode!: string;
}

export class UnitPackageChangeDto {
  @ApiProperty({ example: 0, minimum: 0 })
  @IsInt() @Min(0) @Max(2147483646) version!: number;

  @ApiProperty({ example: '12', pattern: decimal.source })
  @IsString() @Matches(decimal) basePerUnit!: string;

  @ApiProperty() @IsBoolean() wholeOnly!: boolean;
}

export class AddUnitPackageDto extends UnitPackageChangeDto {
  @ApiProperty({ example: 'CASE', pattern: code.source })
  @IsString() @Matches(code) code!: string;
}

export class EditUnitPackageDto extends UnitPackageChangeDto {
  @ApiProperty() @IsBoolean() isActive!: boolean;
}

export class PreviewUnitDto {
  @ApiProperty({ example: 'CASE', pattern: code.source })
  @IsString() @Matches(code) code!: string;

  @ApiProperty({ example: '2', pattern: decimal.source })
  @IsString() @Matches(decimal) quantity!: string;

  @ApiProperty() @IsBoolean() serialized!: boolean;
}

export class UnitPackageViewDto {
  @ApiProperty() id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() basePerUnit!: string;
  @ApiProperty() wholeOnly!: boolean;
  @ApiProperty() isActive!: boolean;
}

export class UnitProfileViewDto {
  @ApiProperty() productId!: string;
  @ApiProperty() baseCode!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ type: [UnitPackageViewDto] }) packages!: UnitPackageViewDto[];
}

export class UnitPreviewViewDto extends PreviewUnitDto {
  @ApiProperty() baseCode!: string;
  @ApiProperty() baseQuantity!: string;
  @ApiProperty() version!: number;
}
