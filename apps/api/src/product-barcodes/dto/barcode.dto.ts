import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';

export class BarcodeValueDto {
  @ApiProperty({ type: String, maxLength: 128, example: '0012345678905' })
  @IsString()
  @MaxLength(128)
  @Matches(/\S/)
  @Matches(/^[^\p{Cc}]+$/u)
  value!: string;
}

export class ProductBarcodeResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  organizationId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  productId!: string;

  @ApiProperty({ type: String })
  value!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class BarcodeProductResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  sku!: string;

  @ApiProperty({ type: String })
  name!: string;
}

export class BarcodeLookupResponseDto extends ProductBarcodeResponseDto {
  @ApiProperty({ type: () => BarcodeProductResponseDto })
  product!: BarcodeProductResponseDto;
}
