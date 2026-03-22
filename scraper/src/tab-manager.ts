import type { BrowserContext, Page } from 'playwright';
import { cfg } from './config.js';
import { scrapeAndIngest } from './search-scraper.js';
import { bidOnProject } from './bid-submitter.js';
import * as backend from './backend-client.js';
import * as log from './logger.js';
import type { TabStatus } from './logger.js';

interface SkillTab {
  skill: string;
  page: Page;
  state: string;
  scraped: number;
  bids: number;
  detail: string;
}

const tabs: SkillTab[] = [];
let running = false;

/**
 * Create one tab per skill and start the scrape-bid loops.
 */
export async function startAll(ctx: BrowserContext): Promise<void> {
  running = true;

  for (const skill of cfg.skills) {
    const page = await ctx.newPage();
    tabs.push({
      skill,
      page,
      state: 'idle',
      scraped: 0,
      bids: 0,
      detail: 'Starting...',
    });
  }

  log.section('Starting ' + tabs.length + ' skill tabs');

  // Close the default blank page if it exists
  const pages = ctx.pages();
  for (const p of pages) {
    if (!tabs.some(t => t.page === p)) {
      await p.close().catch(() => {});
    }
  }

  // Run all skill loops concurrently
  await Promise.allSettled(tabs.map(t => skillLoop(t)));
}

export function stopAll(): void {
  running = false;
}

export function getTabStatuses(): TabStatus[] {
  return tabs.map(t => ({
    skill: t.skill,
    state: t.state,
    scraped: t.scraped,
    bids: t.bids,
    detail: t.detail,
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

        const success = await bidOnProject(tab.page, project);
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
  log.section('Freelancer Auto-Bidder');
  log.printTabTable(statuses);
  console.log('');
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}
