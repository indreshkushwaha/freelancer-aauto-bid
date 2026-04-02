import type { BrowserContext, Page } from 'playwright';
import { cfg, getRoleForSkill } from './config.js';
import type { RoleName } from './config.js';
import { scrapeAndIngest } from './search-scraper.js';
import { bidOnProject } from './bid-submitter.js';
import * as backend from './backend-client.js';
import * as log from './logger.js';
import type { TabStatus } from './logger.js';

interface SkillTab {
  skill: string;
  role: RoleName;
  page: Page;
  state: string;
  scraped: number;
  bids: number;
  detail: string;
}

const activeTabs: SkillTab[] = [];
const completedTabs: SkillTab[] = [];
let running = false;

/**
 * Create skill loops with a concurrency limit of cfg.maxTabs (default 3).
 * Skills are queued and processed as slots become available.
 */
export async function startAll(ctx: BrowserContext): Promise<void> {
  running = true;

  const allSkills = [...cfg.skills];
  const maxConcurrent = Math.min(cfg.maxTabs, allSkills.length);

  log.section(`Starting ${allSkills.length} skills (max ${maxConcurrent} concurrent tabs)`);
  log.info(`Roles: ${cfg.roles.join(', ')}`);
  log.info(`Skills: ${allSkills.join(', ')}`);
  console.log('');

  // Queue-based concurrency: run up to maxConcurrent tabs at a time
  const queue = [...allSkills];
  const existingPages = ctx.pages();
  const workers: Promise<void>[] = [];

  for (let i = 0; i < maxConcurrent; i++) {
    // Reuse existing pages for the first workers to avoid killing the persistent context
    const reusePage = existingPages[i] || null;
    workers.push(workerLoop(ctx, queue, i, reusePage));
  }

  // Close any excess default pages (but only AFTER workers have claimed theirs)
  for (let i = maxConcurrent; i < existingPages.length; i++) {
    await existingPages[i].close().catch(() => {});
  }

  await Promise.allSettled(workers);
}

/**
 * A single worker that keeps pulling skills from the queue until it's empty.
 * Each worker occupies one browser tab slot.
 */
async function workerLoop(
  ctx: BrowserContext,
  queue: string[],
  workerId: number,
  reusePage: Page | null = null,
): Promise<void> {
  let isFirstIteration = true;

  while (running && queue.length > 0) {
    const skill = queue.shift()!;
    const role = getRoleForSkill(skill);

    // Reuse existing page on first iteration, create new ones after
    const page = (isFirstIteration && reusePage) ? reusePage : await ctx.newPage();
    isFirstIteration = false;
    const tab: SkillTab = {
      skill,
      role,
      page,
      state: 'idle',
      scraped: 0,
      bids: 0,
      detail: `Worker ${workerId + 1} starting...`,
    };
    activeTabs.push(tab);
    printStatus();

    try {
      await skillLoop(tab);
    } catch (e) {
      tab.state = 'error';
      tab.detail = (e as Error).message.slice(0, 80);
      log.error(`[${tab.skill}] Worker ${workerId + 1} fatal error: ${(e as Error).message}`);
    }

    // Clean up: close page, move tab to completed
    await page.close().catch(() => {});
    const idx = activeTabs.indexOf(tab);
    if (idx !== -1) activeTabs.splice(idx, 1);

    tab.state = 'completed';
    completedTabs.push(tab);
    printStatus();
  }
}

export function stopAll(): void {
  running = false;
}

export function getTabStatuses(): TabStatus[] {
  const all = [...activeTabs, ...completedTabs];
  return all.map(t => ({
    skill: t.skill,
    state: t.state,
    scraped: t.scraped,
    bids: t.bids,
    detail: `[${t.role}] ${t.detail}`,
  }));
}

/**
 * Main loop for a single skill tab:
 * 1. Scrape search page -> ingest to backend
 * 2. Drain queue: bid on each project one by one
 * 3. When queue is empty, wait and re-scrape
 */
async function skillLoop(tab: SkillTab): Promise<void> {
  while (running) {
    try {
      // Phase 1: Scrape search results
      tab.state = 'scraping';
      tab.detail = 'Scraping search page...';
      printStatus();

      const newCount = await scrapeAndIngest(tab.page, tab.skill);
      tab.scraped += newCount;
      tab.detail = `Scraped ${newCount} new projects`;
      printStatus();

      // Phase 2: Drain the queue (bid on projects one by one)
      tab.state = 'draining';
      let consecutiveEmpty = 0;

      while (running) {
        tab.detail = 'Fetching next project from queue...';
        printStatus();

        const project = await backend.getNext(tab.skill);
        if (!project) {
          consecutiveEmpty++;
          if (consecutiveEmpty >= 2) {
            tab.detail = 'Queue empty';
            break;
          }
          tab.detail = 'Queue empty, rechecking...';
          printStatus();
          await sleep(5000);
          continue;
        }
        consecutiveEmpty = 0;

        tab.state = 'bidding';
        tab.detail = `Bidding: ${project.title.slice(0, 50)}`;
        printStatus();

        const success = await bidOnProject(tab.page, project, tab.role);
        if (success) tab.bids++;

        tab.detail = success ? 'Bid submitted' : 'Bid failed';
        printStatus();

        // Delay between bids to avoid rate limiting
        await sleep(cfg.bidDelayMs);
      }

      // Phase 3: Wait before re-scraping
      tab.state = 'waiting';
      const waitSec = Math.round(cfg.scrapeIntervalMs / 1000);
      tab.detail = `Next scrape in ${waitSec}s`;
      printStatus();

      await sleep(cfg.scrapeIntervalMs);

    } catch (e) {
      tab.state = 'error';
      tab.detail = (e as Error).message.slice(0, 80);
      log.error(`[${tab.skill}] Loop error: ${(e as Error).message}`);
      printStatus();

      // Back off on error
      await sleep(30_000);
    }
  }

  tab.state = 'stopped';
  tab.detail = 'Stopped';
}

function printStatus(): void {
  // Clear previous output and reprint
  const statuses = getTabStatuses();
  process.stdout.write('\x1b[2J\x1b[H'); // clear screen
  log.section(`Freelancer Auto-Bidder — Roles: ${cfg.roles.join(', ')}`);
  log.info(`Active tabs: ${activeTabs.length}/${cfg.maxTabs} | Completed: ${completedTabs.length} | Remaining: ${cfg.skills.length - activeTabs.length - completedTabs.length}`);
  log.printTabTable(statuses);
  console.log('');
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}
