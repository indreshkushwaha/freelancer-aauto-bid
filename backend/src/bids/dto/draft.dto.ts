import { Type } from 'class-transformer';
import { IsNumber, IsString } from 'class-validator';

export class DraftDto {
  @IsString()
  description!: string;

  @IsNumber()
  @Type(() => Number)
  budgetMax!: number;
}
