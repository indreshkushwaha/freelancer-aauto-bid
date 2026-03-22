import { config } from 'dotenv';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '..', '.env') });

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

const cli = parseCliArgs();

export const cfg = {
  backendUrl: (cli.backend as string) || envStr('BACKEND_URL', 'http://localhost:3000'),
  freelancerSite: (cli.site as string) || envStr('FREELANCER_SITE', 'https://www.freelancer.in'),
  skills: ((cli.skills as string) || envStr('SKILLS', 'React'))
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),
  firefoxProfile: (cli['firefox-profile'] as string) || envStr('FIREFOX_PROFILE', 'auto'),
  headless: typeof cli.headless === 'boolean' ? cli.headless : envBool('HEADLESS', false),
  scrapeIntervalMs: envInt('SCRAPE_INTERVAL_MS', 120_000),
  bidDelayMs: envInt('BID_DELAY_MS', 3_000),
  browserDataDir: resolve(__dirname, '..', 'browser-data'),
} as const;
