import { IsOptional, IsString } from 'class-validator';

export class PatchStatusDto {
  @IsString()
  stage!: string;

  @IsOptional()
  @IsString()
  message?: string;
}
