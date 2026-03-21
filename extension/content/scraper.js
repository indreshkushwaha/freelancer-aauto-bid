const API_BASE = 'http://localhost:3000';

function getSkillFromUrl() {
  const q = new URLSearchParams(window.location.search).get('q') || '';
  return decodeURIComponent(q.trim());
}

/**
 * Build project rows using selectors derived from html_page/ reference exports.
 * See freelancer-dom.js: collectSearchProjectCards + parseBudgetFromCardText.
 */
function scrapeProjects() {
  const FA = window.FreelancerDOM;
  if (!FA) {
    console.error('[FA scraper] FreelancerDOM not loaded');
    return [];
  }
  const cards = FA.collectSearchProjectCards();
  const projects = [];
  const urls = new Set();
  for (const { root, link } of cards) {
    const href = link.getAttribute('href') || link.href;
    if (!FA.isProjectJobUrl(href)) {
      continue;
    }
    const url = new URL(href, location.origin).href.split('?')[0];
    if (urls.has(url)) {
      continue;
    }
    urls.add(url);
    let title = (link.textContent || '').trim();
    if (!title || title.length < 3) {
      const heading = root.querySelector('h2, h3, [class*="heading"], [class*="Heading"]');
      title = (heading && heading.textContent.trim()) || url;
    }
    const budgetText = (root.textContent || '').trim();
    const { budgetMin, budgetMax } = FA.parseBudgetFromCardText(budgetText);
    projects.push({ url, title, budgetMin, budgetMax });
  }
  return projects;
}

function scheduleReload(ms) {
  setTimeout(() => window.location.reload(), ms);
}

(async function main() {
  const skill = getSkillFromUrl();
  if (!skill) {
    return;
  }

  const FA = window.FreelancerDOM;
  if (!FA) {
    console.error('[FA scraper] FreelancerDOM not loaded');
    return;
  }
  if (!globalThis.FAExt) {
    console.error('[FA scraper] FAExt not loaded');
    return;
  }

  try {
    await FA.whenDocumentReady();
    const state = await FA.waitForSearchListingsReady(90000);
    if (state === 'timeout') {
      console.warn('[FA scraper] listings wait timed out; scraping anyway');
    }
  } catch (e) {
    console.warn('[FA scraper] wait for page', e);
  }

  const projects = scrapeProjects();

  if (projects.length === 0) {
    scheduleReload(30000);
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/queue/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skill, projects }),
    });
    const data = await res.json().catch(() => ({}));
    const newCount = typeof data.newCount === 'number' ? data.newCount : 0;

    await FAExt.sendMessage({ type: 'SCRAPE_DONE', skill: String(skill).trim() });

    if (newCount > 0) {
      setTimeout(() => window.location.reload(), 120000);
    } else {
      scheduleReload(30000);
    }
  } catch (e) {
    console.error('[FA scraper]', e);
    scheduleReload(30000);
  }
})();
