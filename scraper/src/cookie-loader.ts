import { readFileSync, copyFileSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import Database from 'better-sqlite3';
import * as log from './logger.js';

interface FirefoxCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None';
}

/**
 * Playwright-compatible cookie shape.
 */
export interface PlaywrightCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None';
}

/**
 * Find the default Firefox profile directory by reading profiles.ini.
 */
function findFirefoxProfileDir(): string | null {
  const firefoxDir = join(homedir(), '.mozilla', 'firefox');
  const iniPath = join(firefoxDir, 'profiles.ini');

  if (!existsSync(iniPath)) {
    log.warn('profiles.ini not found at ' + iniPath);
    return null;
  }

  const ini = readFileSync(iniPath, 'utf-8');

  // Strategy 1: [Install*] section with Locked=1 — this is the actively used profile
  const installMatch = ini.match(/\[Install[^\]]*\]([^[]*Locked\s*=\s*1[^[]*)/i);
  if (installMatch) {
    const block = installMatch[1];
    const defaultLine = block.match(/^Default\s*=\s*(.+)/im);
    if (defaultLine) {
      const profilePath = defaultLine[1].trim();
      const fullPath = join(firefoxDir, profilePath);
      if (existsSync(fullPath)) {
        log.info('Found locked install profile: ' + profilePath);
        return fullPath;
      }
    }
  }

  // Strategy 2: [Profile*] with Default=1
  const profileSections = ini.split(/(?=\[Profile\d+\])/);
  for (const section of profileSections) {
    if (!/\[Profile\d+\]/.test(section)) continue;
    const lines = section.split('\n').map(l => l.trim());
    const isDefault = lines.some(l => /^Default\s*=\s*1/i.test(l));
    if (!isDefault) continue;

    const pathLine = lines.find(l => /^Path\s*=/i.test(l));
    const isRelative = lines.find(l => /^IsRelative\s*=/i.test(l));
    if (!pathLine) continue;

    const profilePath = pathLine.split('=')[1].trim();
    const rel = isRelative ? isRelative.split('=')[1].trim() !== '0' : true;
    return rel ? join(firefoxDir, profilePath) : profilePath;
  }

  // Strategy 3: look for directories with cookies.sqlite
  try {
    const dirs = readdirSync(firefoxDir);
    for (const d of dirs) {
      const candidate = join(firefoxDir, d, 'cookies.sqlite');
      if (existsSync(candidate)) {
        log.info('Found profile with cookies: ' + d);
        return join(firefoxDir, d);
      }
    }
    const defaultRelease = dirs.find(d => d.endsWith('.default-release') || d.endsWith('.default-esr'));
    if (defaultRelease) return join(firefoxDir, defaultRelease);
  } catch { /* ignore */ }

  return null;
}

/**
 * Open cookies.sqlite safely (copies to temp if locked by running Firefox).
 */
function openCookieDb(profileDir: string): Database.Database | null {
  const dbPath = join(profileDir, 'cookies.sqlite');
  if (!existsSync(dbPath)) {
    log.warn('cookies.sqlite not found in ' + profileDir);
    return null;
  }

  // Always copy to temp first — Firefox holds a WAL lock when running
  log.info('Copying cookies.sqlite to temp (avoids lock issues)...');
  const tmpDir = mkdtempSync(join(tmpdir(), 'fa-cookies-'));
  const tmpPath = join(tmpDir, 'cookies.sqlite');
  try {
    copyFileSync(dbPath, tmpPath);
    for (const suffix of ['-wal', '-shm']) {
      const src = dbPath + suffix;
      if (existsSync(src)) copyFileSync(src, tmpPath + suffix);
    }
    return new Database(tmpPath, { readonly: true, fileMustExist: true });
  } catch (e) {
    log.warn('Failed to copy/open cookies.sqlite: ' + (e as Error).message);
    return null;
  }
}

/**
 * Extract Freelancer cookies from the user's Firefox profile.
 * Returns Playwright-compatible cookies array.
 */
export async function loadFirefoxCookies(
  profilePathOrAuto: string,
): Promise<PlaywrightCookie[]> {
  let profileDir: string | null;

  if (profilePathOrAuto === 'auto') {
    profileDir = findFirefoxProfileDir();
    if (!profileDir) {
      log.warn('Could not auto-detect Firefox profile directory');
      return [];
    }
    log.info('Auto-detected Firefox profile: ' + profileDir);
  } else {
    profileDir = resolve(profilePathOrAuto);
    if (!existsSync(profileDir)) {
      log.warn('Specified Firefox profile does not exist: ' + profileDir);
      return [];
    }
  }

  const db = openCookieDb(profileDir);
  if (!db) return [];

  try {
    const rows = db
      .prepare(
        `SELECT name, value, host, path, expiry, isSecure, isHttpOnly, sameSite
         FROM moz_cookies
         WHERE host LIKE '%freelancer%'`,
      )
      .all() as Array<{
      name: string;
      value: string;
      host: string;
      path: string;
      expiry: number;
      isSecure: number;
      isHttpOnly: number;
      sameSite: number;
    }>;

    const cookies: PlaywrightCookie[] = rows.map(r => ({
      name: r.name,
      value: r.value,
      domain: r.host.startsWith('.') ? r.host : '.' + r.host,
      path: r.path,
      expires: r.expiry,
      httpOnly: r.isHttpOnly === 1,
      secure: r.isSecure === 1,
      sameSite: r.sameSite === 2 ? 'Strict' : r.sameSite === 1 ? 'Lax' : 'None',
    }));

    log.ok(`Loaded ${cookies.length} Freelancer cookies from Firefox`);
    return cookies;
  } finally {
    db.close();
  }
}
