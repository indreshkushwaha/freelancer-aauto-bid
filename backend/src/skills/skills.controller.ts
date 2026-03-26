import { Body, Controller, Get, Post } from '@nestjs/common';
import { SkillsService } from './skills.service';
import { ValidateSkillsDto } from './dto/validate-skills.dto';
import * as fs from 'fs';
import * as path from 'path';

@Controller('api/skills')
export class SkillsController {
  constructor(private readonly skills: SkillsService) {}

  private logUnmatchedSkills(projectSkills: string[], missing: string[], matchPercentage: number): void {
    try {
      const dataDir = process.env.DATA_DIR ?? path.join('..', 'data');
      const logFile = path.join(dataDir, 'not-matched-skills.txt');
      const timestamp = new Date().toISOString();
      const total = projectSkills.length;
      const matched = total - missing.length;
      const logEntry = `${timestamp} | [${projectSkills.join(',')}] | ${matched}/${total} (${matchPercentage}%) | Missing: [${missing.join(',')}]\n`;
      fs.appendFileSync(logFile, logEntry);
    } catch (e) {
      // Silent fail - don't block validation
    }
  }

  @Get('whitelist')
  whitelist() {
    return { skills: this.skills.getWhitelistLines() };
  }

  @Post('validate')
  validate(@Body() body: ValidateSkillsDto) {
    const result = this.skills.validateProjectSkills(body.skills ?? []);
    
    // Log unmatched skills for analysis
    if (!result.ok && result.missing.length > 0) {
      this.logUnmatchedSkills(result.projectSkills, result.missing, result.matchPercentage);
    }
    
    return result;
  }
}
