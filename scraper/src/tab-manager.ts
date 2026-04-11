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

let currentMode: 'full' | 'ws-only' = 'full';

/**
 * Create skill loops with a concurrency limit of cfg.maxTabs (default 3).
 * Skills are queued and processed as slots become available.
 * 
 * @param mode 'full' (scrape + bid) or 'ws-only' (consume queue + bid, no scraping)
 */
export async function startAll(ctx: BrowserContext, mode: 'full' | 'ws-only' = 'full'): Promise<void> {
  running = true;
  currentMode = mode;

  const allSkills = [...cfg.skills];
  const maxConcurrent = Math.min(cfg.maxTabs, allSkills.length);

  log.section(`Starting ${allSkills.length} skills (max ${maxConcurrent} concurrent tabs)`);
  log.info(`Roles: ${cfg.roles.join(', ')}`);
  log.info(`Skills: ${allSkills.join(', ')}`);
  console.log('');

  // Queue-based concurrency: run up to maxConcurrent tabs at a time
  const queue = [...allSkills];
  
  // Protect the WS listener's background tab from being reused or closed by workers
  const safePages = ctx.pages().filter(p => {
    try {
      return !p.url().includes('dashboard');
    } catch {
      return true;
    }
  });

  const workers: Promise<void>[] = [];

  for (let i = 0; i < maxConcurrent; i++) {
    // Reuse existing safe pages for the first workers to avoid killing the persistent context
    const reusePage = safePages[i] || null;
    workers.push(workerLoop(ctx, queue, i, reusePage));
  }

  // Close any excess empty default pages (after workers have claimed theirs)
  for (let i = maxConcurrent; i < safePages.length; i++) {
    await safePages[i].close().catch(() => {});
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
  // Workers reuse a single page for their entire lifecycle to rapidly sweep across skills
  const page = reusePage || await ctx.newPage();

  while (running && queue.length > 0) {
    const skill = queue.shift()!;
    const role = getRoleForSkill(skill);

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
    if (currentMode === 'full') printStatus();

    try {
      await skillLoop(tab);
    } catch (e) {
      tab.state = 'error';
      tab.detail = (e as Error).message.slice(0, 80);
      log.error(`[${tab.skill}] Worker ${workerId + 1} fatal error: ${(e as Error).message}`);
    }

    // Clean up: move tab to completed temporarily, put skill back in queue for infinite rotation
    const idx = activeTabs.indexOf(tab);
    if (idx !== -1) activeTabs.splice(idx, 1);

    queue.push(skill); // Re-queue skill for infinite round-robin

    // Brief safety sleep before hitting the next skill to prevent CPU burn on fast empty checks
    if (currentMode === 'ws-only') await sleep(250); 
  }

  // Cleanup tab on shutdown
  await page.close().catch(() => {});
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
  try {
    // Phase 1: Scrape search results (ONLY in 'full' mode)
      if (currentMode === 'full') {
        tab.state = 'scraping';
        tab.detail = 'Scraping search page...';
        printStatus();

        const newCount = await scrapeAndIngest(tab.page, tab.skill);
        tab.scraped += newCount;
        tab.detail = `Scraped ${newCount} new projects`;
        printStatus();
      } else {
      tab.state = 'waiting (ws)';
      tab.detail = 'Checking incoming WS projects...';
    }

      // Phase 2: Drain the queue (bid on projects one by one)
      tab.state = 'draining';
      let consecutiveEmpty = 0;

      while (running) {
        tab.detail = 'Fetching next project from queue...';
        printStatus();

        const project = await backend.getNext(tab.skill);
      if (!project) {
        if (currentMode === 'full') {
          consecutiveEmpty++;
          if (consecutiveEmpty >= 2) {
            tab.detail = 'Queue empty';
            break; // breaks inner queue loop -> goes to Phase 3 sleep -> rescrape
          }
          tab.detail = 'Queue empty, rechecking...';
          printStatus();
          await sleep(5000);
          continue;
        } else {
          // In ws-only mode, queue empty -> instantly break so we can sweep the next skill
          break;
        }
      }
      consecutiveEmpty = 0;

        tab.state = 'bidding';
        tab.detail = `Bidding: ${project.title.slice(0, 50)}`;
        printStatus();

        const success = await bidOnProject(tab.page, project, tab.role);
        if (success) tab.bids++;

        tab.detail = success ? 'Bid submitted' : 'Bid failed';
        
        // In WS mode, append log linearly instead of screen clearing UI
        if (currentMode === 'ws-only') {
          if (success) log.ok(`[${tab.skill}] ✅ Bid submitted: ${project.title}`);
          else log.error(`[${tab.skill}] ❌ Bid failed: ${project.title}`);
        } else {
          printStatus();
        }

        // Delay between bids to avoid rate limiting
        await sleep(cfg.bidDelayMs);
      }

      // Phase 3: Wait before re-scraping (ONLY in full mode)
      if (currentMode === 'full') {
        tab.state = 'waiting';
        const waitSec = Math.round(cfg.scrapeIntervalMs / 1000);
        tab.detail = `Next scrape in ${waitSec}s`;
        printStatus();
  
        await sleep(cfg.scrapeIntervalMs);
      }

    } catch (e) {
      tab.state = 'error';
      tab.detail = (e as Error).message.slice(0, 80);
      log.error(`[${tab.skill}] Loop error: ${(e as Error).message}`);
      printStatus();

    // Back off on error
    await sleep(30_000);
  }

  tab.state = 'stopped';
  tab.detail = 'Stopped';
}

function printStatus(): void {
  // If we are in WS-only mode, we do NOT use the terminal clearing table UI.
  // We want to keep the terminal linear so WS log banners are not erased.
  if (currentMode === 'ws-only') return;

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
