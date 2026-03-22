import type { Page } from 'playwright';
import { cfg } from './config.js';
import * as backend from './backend-client.js';
import * as log from './logger.js';

export interface ScrapedProject {
  url: string;
  title: string;
  budgetMin?: number;
  budgetMax?: number;
}

/**
 * Scraping function as a string — evaluated inside the browser page.
 * Must be a plain string to avoid tsx/esbuild injecting __name helpers
 * that don't exist in the browser JS context.
 */
const SCRAPE_CARDS_FN = `(() => {
  var seenUrls = {};
  var results = [];

  function isProjectUrl(href) {
    if (!href || href.indexOf('javascript:') === 0) return false;
    try {
      var u = new URL(href, location.origin);
      if (!/^(www\\.)?freelancer\\.(com|in)$/i.test(u.hostname)) return false;
      var p = u.pathname;
      return (/^\\/projects\\/.+/i.test(p) && !/\\/projects\\/search/i.test(p)) ||
             (/^\\/project\\/.+/i.test(p) && !/\\/project\\/search/i.test(p));
    } catch(e) { return false; }
  }

  function addResult(linkEl, cardRoot) {
    var href = linkEl.getAttribute('href') || linkEl.href;
    if (!isProjectUrl(href)) return;
    var fullUrl = new URL(href, location.origin).href.split('?')[0];
    if (seenUrls[fullUrl]) return;
    seenUrls[fullUrl] = true;

    var titleEl = cardRoot.querySelector('a.JobSearchCard-primary-heading-link') ||
                  cardRoot.querySelector('h2.Title-text') ||
                  cardRoot.querySelector('h2, h3');
    var title = (titleEl && titleEl.textContent || '').trim() ||
                (linkEl.textContent || '').trim() || '(untitled)';
    if (title.length > 200) title = title.slice(0, 200);

    var text = (cardRoot.textContent || '').replace(/\\s+/g, ' ');
    var budgetMin, budgetMax;

    var range = text.match(/(?:₹|Rs\\.?|USD|\\$)\\s*([\\d,.]+)\\s*[-–]\\s*(?:₹|Rs\\.?|USD|\\$)?\\s*([\\d,.]+)/i);
    if (range) {
      var a = parseFloat(range[1].replace(/,/g, ''));
      var b = parseFloat(range[2].replace(/,/g, ''));
      if (!isNaN(a) && !isNaN(b)) { budgetMin = Math.min(a, b); budgetMax = Math.max(a, b); }
    } else {
      var single = text.match(/(?:₹|Rs\\.?|USD|\\$)\\s*([\\d,.]+)/);
      if (single) {
        var v = parseFloat(single[1].replace(/,/g, ''));
        if (!isNaN(v)) { budgetMin = v; budgetMax = v; }
      }
    }
    results.push({ url: fullUrl, title: title, budgetMin: budgetMin, budgetMax: budgetMax });
  }

  // Strategy 1: .JobSearchCard-item (server-rendered)
  document.querySelectorAll('.JobSearchCard-item').forEach(function(item) {
    var link = item.querySelector('a.JobSearchCard-primary-heading-link[href]') ||
               item.querySelector('a[data-heading-link][href]') ||
               item.querySelector('a[href*="/projects/"]');
    if (link) addResult(link, item);
  });
  if (results.length > 0) return results;

  // Strategy 2: a[fltrackinglabel="RedirectToPVP"] (Angular SPA)
  document.querySelectorAll('a[fltrackinglabel="RedirectToPVP"]').forEach(function(a) {
    addResult(a, a.querySelector('fl-project-contest-card') || a);
  });
  if (results.length > 0) return results;

  // Strategy 3: fl-project-contest-card (Angular SPA)
  document.querySelectorAll('fl-project-contest-card').forEach(function(card) {
    var a = card.closest('a[href]');
    if (a) addResult(a, card);
  });
  if (results.length > 0) return results;

  // Strategy 4: brute force
  document.querySelectorAll('a[href*="/projects/"], a[href*="/project/"]').forEach(function(a) {
    addResult(a, a.closest('.JobSearchCard-item, fl-project-contest-card, article, li, div') || a.parentElement);
  });
  return results;
})()`;

/**
 * Navigate to the Freelancer search page for a given skill and scrape project cards.
 * Uses the same 4-strategy approach as the browser extension, but with Playwright's
 * native waitForSelector which handles both server-rendered and SPA pages.
 */
export async function scrapeSearchPage(page: Page, skill: string): Promise<ScrapedProject[]> {
  const searchUrl = `${cfg.freelancerSite}/search/projects/?q=${encodeURIComponent(skill)}`;
  log.info(`[${skill}] Navigating to ${searchUrl}`);

  await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });

  // Wait for at least one type of project card to appear
  try {
    await page.waitForSelector(
      [
        '.JobSearchCard-item',
        'a[fltrackinglabel="RedirectToPVP"]',
        'fl-project-contest-card',
        'a[href*="/projects/"]',
      ].join(', '),
      { timeout: 45_000 },
    );
  } catch {
    log.warn(`[${skill}] No project cards found after 45s`);
    return [];
  }

  // Small delay for any remaining rendering
  await page.waitForTimeout(2000);

  // Scraping logic as a string to avoid tsx/esbuild __name injection in browser context
  const projects = await page.evaluate(SCRAPE_CARDS_FN) as ScrapedProject[];

  log.ok(`[${skill}] Scraped ${projects.length} projects`);
  return projects;
}

/**
 * Scrape the search page and ingest results into the backend.
 * Returns the count of new projects added to the queue.
 */
export async function scrapeAndIngest(page: Page, skill: string): Promise<number> {
  const projects = await scrapeSearchPage(page, skill);
  if (projects.length === 0) {
    log.warn(`[${skill}] No projects found on search page`);
    return 0;
  }

  try {
    const result = await backend.ingest(skill, projects);
    log.ok(`[${skill}] Ingested: ${result.newCount} new / ${projects.length} total`);
    return result.newCount;
  } catch (e) {
    log.error(`[${skill}] Ingest failed: ${(e as Error).message}`);
    return 0;
  }
}
