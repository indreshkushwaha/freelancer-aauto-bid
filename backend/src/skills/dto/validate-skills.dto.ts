import { IsArray, IsString } from 'class-validator';

export class ValidateSkillsDto {
  @IsArray()
  @IsString({ each: true })
  skills!: string[];
}
