import { Type } from 'class-transformer';
import {
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class IngestProjectDto {
  @IsString()
  url!: string;

  @IsString()
  title!: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  budgetMin?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  budgetMax?: number;
}

export class IngestDto {
  @IsString()
  skill!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => IngestProjectDto)
  projects!: IngestProjectDto[];
}
