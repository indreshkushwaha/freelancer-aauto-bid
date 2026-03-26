import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';

const SKILLS_FILE = 'skills.txt';

/** Section headers in skills.txt that are not real skill names */
const SKIP_NORMALIZED = new Set([
  'skills required',
  'must-have skills',
  'saas skills required',
  'skill',
]);

@Injectable()
export class SkillsService implements OnModuleInit {
  private readonly logger = new Logger(SkillsService.name);
  private dataDir!: string;
  /** Normalized keys (incl. .js-stripped variants) allowed for project tags */
  private allowKeys = new Set<string>();

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const dir =
      this.config.get<string>('DATA_DIR') ?? path.join('..', 'data');
    this.dataDir = path.isAbsolute(dir) ? dir : path.resolve(process.cwd(), dir);
    this.reloadWhitelist();
  }

  /** Re-read skills.txt from disk */
  reloadWhitelist(): void {
    const filePath = path.join(this.dataDir, SKILLS_FILE);
    this.allowKeys.clear();
    if (!fs.existsSync(filePath)) {
      this.logger.warn(`No ${SKILLS_FILE} at ${filePath} — all projects will be skipped`);
      return;
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      const t = normKey(line);
      if (!t || SKIP_NORMALIZED.has(t)) continue;
      for (const k of keyVariantsFromLine(line)) {
        this.allowKeys.add(k);
      }
    }
    const lineCount = lines.filter((l) => {
      const t = normKey(l);
      return t && !SKIP_NORMALIZED.has(t);
    }).length;
    this.logger.log(
      `Loaded ${this.allowKeys.size} whitelist keys from ${SKILLS_FILE} (${lineCount} skill lines)`,
    );
  }

  /** Raw lines (trimmed, non-empty), excluding obvious headers */
  getWhitelistLines(): string[] {
    const filePath = path.join(this.dataDir, SKILLS_FILE);
    if (!fs.existsSync(filePath)) return [];
    return fs
      .readFileSync(filePath, 'utf-8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => {
        const t = normKey(l);
        return t && !SKIP_NORMALIZED.has(t);
      });
  }

  /**
   * At least 80% of project-listed skills must match the whitelist (normalized / .js variants).
   * Empty projectSkills → not ok (cannot verify).
   */
  validateProjectSkills(projectSkills: string[]): {
    ok: boolean;
    missing: string[];
    projectSkills: string[];
    matchPercentage: number;
  } {
    const tags = projectSkills
      .map((s) => s.trim())
      .filter(Boolean);
    if (tags.length === 0) {
      return {
        ok: false,
        missing: ['(no skills found on project)'],
        projectSkills: [],
        matchPercentage: 0,
      };
    }
    if (this.allowKeys.size === 0) {
      return {
        ok: false,
        missing: ['(whitelist file missing or empty)'],
        projectSkills: tags,
        matchPercentage: 0,
      };
    }
    const missing: string[] = [];
    let matchedCount = 0;
    for (const tag of tags) {
      if (this.tagAllowed(tag)) {
        matchedCount++;
      } else {
        missing.push(tag);
      }
    }
    const matchPercentage = Math.round((matchedCount / tags.length) * 100);
    const ok = matchPercentage >= 80;
    return {
      ok,
      missing,
      projectSkills: tags,
      matchPercentage,
    };
  }

  private tagAllowed(tag: string): boolean {
    for (const k of keyVariantsFromLine(tag)) {
      if (this.allowKeys.has(k)) return true;
    }
    return false;
  }
}

export function normKey(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Keys used for whitelist membership and tag checks */
export function keyVariantsFromLine(line: string): string[] {
  const k = normKey(line);
  if (!k) return [];
  const out = new Set<string>([k]);
  if (k.endsWith('.js')) {
    const noJs = k.slice(0, -3).trim();
    if (noJs) out.add(noJs);
  }
  return [...out];
}
