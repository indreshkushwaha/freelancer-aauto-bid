import { config } from 'dotenv';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, existsSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '..', '.env') });

// ── Helpers ──────────────────────────────────────────────────────────────

function envStr(key: string, fallback: string): string {
  return process.env[key]?.trim() || fallback;
}

function envInt(key: string, fallback: number): number {
  const v = process.env[key]?.trim();
  if (!v) return fallback;
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? fallback : n;
}

function envBool(key: string, fallback: boolean): boolean {
  const v = process.env[key]?.trim().toLowerCase();
  if (!v) return fallback;
  return v === 'true' || v === '1' || v === 'yes';
}

function parseCliArgs(): Record<string, string | boolean> {
  const args: Record<string, string | boolean> = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--headed') { args.headless = false; continue; }
    if (a === '--headless') { args.headless = true; continue; }
    if (a.startsWith('--') && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      args[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) {
      args[a.slice(2)] = true;
    }
  }
  return args;
}

// ── Role-skills mapping ──────────────────────────────────────────────────

const ROLE_SKILLS_PATH = resolve(__dirname, '..', '..', 'data', 'role-skills.json');

/** All valid role names (exact labels from the Freelancer "Select a profile" dropdown). */
const VALID_ROLES = ['General', 'Aws/Devops', 'AI/ML', 'Automation Specialist'] as const;
export type RoleName = (typeof VALID_ROLES)[number];

/**
 * Load the role-skills mapping from data/role-skills.json.
 * Returns a Record where keys are role names and values are skill arrays.
 */
function loadRoleSkillsMap(): Record<string, string[]> {
  if (!existsSync(ROLE_SKILLS_PATH)) {
    console.error(`[config] role-skills.json not found at ${ROLE_SKILLS_PATH}`);
    return {};
  }
  return JSON.parse(readFileSync(ROLE_SKILLS_PATH, 'utf-8'));
}

/**
 * Fuzzy-match a user-provided role string to an exact valid role name.
 * e.g. "automation" → "Automation Specialist", "aws" → "Aws/Devops"
 * Returns the matched role or null.
 */
function fuzzyMatchRole(input: string): RoleName | null {
  const lower = input.trim().toLowerCase();
  // Exact match first
  for (const role of VALID_ROLES) {
    if (role.toLowerCase() === lower) return role;
  }
  // Partial / fuzzy match
  for (const role of VALID_ROLES) {
    if (role.toLowerCase().includes(lower) || lower.includes(role.toLowerCase())) {
      return role;
    }
  }
  return null;
}

/**
 * Parse the --role argument into an array of valid role names.
 * Supports: "Automation Specialist", "Automation Specialist,Aws/Devops", "all"
 */
function parseRoles(raw: string): RoleName[] {
  if (raw.trim().toLowerCase() === 'all') {
    return [...VALID_ROLES];
  }
  const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
  const roles: RoleName[] = [];
  for (const part of parts) {
    const matched = fuzzyMatchRole(part);
    if (matched) {
      if (!roles.includes(matched)) roles.push(matched);
    } else {
      console.error(`[config] Unknown role "${part}" — valid roles: ${VALID_ROLES.join(', ')}`);
      console.error(`[config] Falling back to "General" for "${part}"`);
      if (!roles.includes('General')) roles.push('General');
    }
  }
  return roles.length > 0 ? roles : ['General'];
}

/**
 * Parse the --skills argument.
 * - "all"           → auto-select skills from role-skills.json based on active roles
 * - "skill1,skill2" → split comma-separated list
 * - "file.json"     → read JSON file containing a string array
 */
function parseSkills(raw: string, roles: RoleName[]): string[] {
  // "all" mode — merge skills from all active roles
  if (raw.trim().toLowerCase() === 'all') {
    const map = loadRoleSkillsMap();
    const merged = new Set<string>();
    for (const role of roles) {
      const skills = map[role];
      if (skills) {
        for (const s of skills) merged.add(s);
      } else {
        console.error(`[config] No skill mapping found for role "${role}" in role-skills.json`);
      }
    }
    return [...merged];
  }

  // JSON file mode — read from a .json file
  if (raw.trim().endsWith('.json')) {
    const filePath = resolve(process.cwd(), raw.trim());
    if (!existsSync(filePath)) {
      console.error(`[config] Skills file not found: ${filePath}`);
      return ['React'];
    }
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf-8'));
      if (Array.isArray(parsed)) {
        return parsed.map(String).map(s => s.trim()).filter(Boolean);
      }
      console.error(`[config] Skills file must contain a JSON array. Got: ${typeof parsed}`);
      return ['React'];
    } catch (e) {
      console.error(`[config] Failed to parse skills file: ${(e as Error).message}`);
      return ['React'];
    }
  }

  // Comma-separated mode
  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

// ── Build config ─────────────────────────────────────────────────────────

const cli = parseCliArgs();

const roleArg = (cli.role as string) || envStr('ROLE', 'General');
const roles = parseRoles(roleArg);

const skillsArg = (cli.skills as string) || envStr('SKILLS', 'React');
const skills = parseSkills(skillsArg, roles);

export const cfg = {
  backendUrl: (cli.backend as string) || envStr('BACKEND_URL', 'http://localhost:3000'),
  freelancerSite: (cli.site as string) || envStr('FREELANCER_SITE', 'https://www.freelancer.in'),

  /** Active roles for this run (e.g. ["Automation Specialist", "Aws/Devops"]). */
  roles,
  /** The primary role (first in the list). Used for profile selection in bid form. */
  role: roles[0],
  /** Merged skill list to search for (deduplicated across all active roles). */
  skills,

  firefoxProfile: (cli['firefox-profile'] as string) || envStr('FIREFOX_PROFILE', 'auto'),
  headless: typeof cli.headless === 'boolean' ? cli.headless : envBool('HEADLESS', false),
  scrapeIntervalMs: envInt('SCRAPE_INTERVAL_MS', 120_000),
  bidDelayMs: envInt('BID_DELAY_MS', 3_000),
  browserDataDir: resolve(__dirname, '..', 'browser-data'),

  /** Max number of concurrent browser tabs for skill loops. */
  maxTabs: envInt('MAX_TABS', 3),
} as const;

/** Map each skill back to its originating role for bid-time dropdown selection. */
function buildSkillToRoleMap(activeRoles: RoleName[]): Record<string, RoleName> {
  const map = loadRoleSkillsMap();
  const result: Record<string, RoleName> = {};
  for (const role of activeRoles) {
    const roleSkills = map[role];
    if (roleSkills) {
      for (const skill of roleSkills) {
        // First role wins if a skill appears under multiple roles
        if (!result[skill.toLowerCase()]) {
          result[skill.toLowerCase()] = role;
        }
      }
    }
  }
  return result;
}

/** Lookup: skill name (lowercase) → the role to select in the bid dropdown. */
export const skillToRole: Record<string, RoleName> = buildSkillToRoleMap(roles);

/**
 * Get the role to select in the bid form dropdown for a given skill.
 * Falls back to the primary role if no specific mapping is found.
 */
export function getRoleForSkill(skill: string): RoleName {
  return skillToRole[skill.toLowerCase()] || cfg.role;
}
