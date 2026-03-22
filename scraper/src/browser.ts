import { firefox, type BrowserContext } from 'playwright';
import { existsSync, mkdirSync } from 'node:fs';
import { cfg } from './config.js';
import { loadFirefoxCookies, type PlaywrightCookie } from './cookie-loader.js';
import * as log from './logger.js';

let context: BrowserContext | null = null;

/**
 * Launch a persistent Firefox browser context.
 * - Injects cookies from the real Firefox profile on first run.
 * - On subsequent runs cookies are already in the persistent profile.
 * - Validates login by navigating to Freelancer and checking for a logged-in indicator.
 */
export async function launchBrowser(): Promise<BrowserContext> {
  if (context) return context;

  if (!existsSync(cfg.browserDataDir)) {
    mkdirSync(cfg.browserDataDir, { recursive: true });
  }

  log.info(`Launching Firefox (${cfg.headless ? 'headless' : 'headed'})...`);

  context = await firefox.launchPersistentContext(cfg.browserDataDir, {
    headless: cfg.headless,
    viewport: { width: 1366, height: 900 },
    locale: 'en-US',
    timezoneId: 'Asia/Kolkata',
    args: [],
  });

  // Inject cookies from real Firefox profile
  try {
    const cookies = await loadFirefoxCookies(cfg.firefoxProfile);
    if (cookies.length > 0) {
      await context.addCookies(cookies);
      log.ok('Injected ' + cookies.length + ' cookies into browser context');
    } else {
      log.warn('No cookies loaded — will need manual login');
    }
  } catch (e) {
    log.warn('Cookie loading failed: ' + (e as Error).message);
    log.warn('Will attempt manual login instead');
  }

  // Validate login
  const loginOk = await validateLogin(context);
  if (!loginOk) {
    log.warn('Not logged in to Freelancer. Please log in manually in the browser window.');
    if (cfg.headless) {
      log.error('Cannot log in interactively in headless mode. Re-run with --headed');
      await context.close();
      process.exit(1);
    }
    log.info('Waiting for manual login... (navigate to freelancer.in and log in)');
    await waitForManualLogin(context);
  }

  return context;
}

async function validateLogin(ctx: BrowserContext): Promise<boolean> {
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto(cfg.freelancerSite + '/dashboard', {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page.waitForTimeout(3000);

    const url = page.url();
    // If redirected to login page, not logged in
    if (url.includes('/login') || url.includes('/signup')) {
      return false;
    }

    // Check for any logged-in indicator
    const hasAvatar = await page.locator(
      'fl-user-avatar, .user-avatar, [data-testid="user-avatar"], .NavItem-avatar, .Header-userDetails',
    ).count();

    if (hasAvatar > 0) {
      log.ok('Logged in to Freelancer');
      return true;
    }

    // If we're on the dashboard and not redirected, probably logged in
    if (url.includes('/dashboard') || url.includes('/discover')) {
      log.ok('Appears to be logged in (on dashboard)');
      return true;
    }

    return false;
  } catch (e) {
    log.warn('Login validation error: ' + (e as Error).message);
    return false;
  }
}

async function waitForManualLogin(ctx: BrowserContext): Promise<void> {
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto(cfg.freelancerSite + '/login', { waitUntil: 'domcontentloaded' });

  // Poll every 5 seconds until the user logs in
  const maxWait = 300_000; // 5 minutes
  const start = Date.now();

  while (Date.now() - start < maxWait) {
    await page.waitForTimeout(5000);
    const url = page.url();
    if (!url.includes('/login') && !url.includes('/signup')) {
      const isLoggedIn = await validateLogin(ctx);
      if (isLoggedIn) {
        log.ok('Manual login successful');
        return;
      }
    }
  }

  log.error('Login timeout (5 minutes). Exiting.');
  await ctx.close();
  process.exit(1);
}

export async function closeBrowser(): Promise<void> {
  if (context) {
    try {
      await context.close();
    } catch {
      // Browser may already be closed
    }
    context = null;
  }
}

export function getContext(): BrowserContext {
  if (!context) throw new Error('Browser not launched');
  return context;
}
