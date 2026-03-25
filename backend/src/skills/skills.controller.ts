import { Body, Controller, Get, Post } from '@nestjs/common';
import { SkillsService } from './skills.service';
import { ValidateSkillsDto } from './dto/validate-skills.dto';

@Controller('api/skills')
export class SkillsController {
  constructor(private readonly skills: SkillsService) {}

  @Get('whitelist')
  whitelist() {
    return { skills: this.skills.getWhitelistLines() };
  }

  @Post('validate')
  validate(@Body() body: ValidateSkillsDto) {
    return this.skills.validateProjectSkills(body.skills ?? []);
  }
}
