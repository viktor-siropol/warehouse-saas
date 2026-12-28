import { ApiProperty } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { StocktakeVersionDto } from './stocktakes.dto.js';

export class ReconcileDto extends StocktakeVersionDto {
  @ApiProperty({ maxLength: 160, example: 'Verified recount' })
  @IsString() @Matches(/\S/) @MaxLength(160) reason!: string;

  @ApiProperty({ type: [String], description: 'Exact serial IDs explicitly approved for disposal. Send [] for none.' })
  @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) disposeSerialIds!: string[];
}
