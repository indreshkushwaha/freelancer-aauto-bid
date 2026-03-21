const API_BASE = 'http://localhost:3000';

function getSkillFromUrl() {
  const q = new URLSearchParams(window.location.search).get('q') || '';
  return decodeURIComponent(q.trim());
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function selectCards() {
  const sels = [
    '[data-testid="job-card"]',
    '.JobSearchCard',
    '.JobCard',
    'article[class*="Job"]',
    'a[href*="/projects/"]',
  ];
  const seen = new Set();
  const out = [];
  for (const sel of sels) {
    document.querySelectorAll(sel).forEach((el) => {
      if (seen.has(el)) {
        return;
      }
      seen.add(el);
      const link =
        el.tagName === 'A' && el.href?.includes('/projects/')
          ? el
          : el.querySelector('a[href*="/projects/"]');
      if (!link || !link.href) {
        return;
      }
      out.push({ root: el, link });
    });
  }
  return out;
}

function parseBudget(text) {
  if (!text) {
    return { budgetMin: undefined, budgetMax: undefined };
  }
  const nums = text.match(/[\d,.]+/g);
  if (!nums || nums.length === 0) {
    return { budgetMin: undefined, budgetMax: undefined };
  }
  const parsed = nums.map((n) => parseFloat(n.replace(/,/g, ''))).filter((n) => !Number.isNaN(n));
  if (parsed.length === 0) {
    return { budgetMin: undefined, budgetMax: undefined };
  }
  if (parsed.length === 1) {
    return { budgetMin: parsed[0], budgetMax: parsed[0] };
  }
  return { budgetMin: Math.min(...parsed), budgetMax: Math.max(...parsed) };
}

function scrapeProjects() {
  const cards = selectCards();
  const projects = [];
  const urls = new Set();
  for (const { root, link } of cards) {
    const url = link.href.split('?')[0];
    if (urls.has(url)) {
      continue;
    }
    urls.add(url);
    const title = (link.textContent || '').trim() || url;
    const budgetText = root.textContent || '';
    const { budgetMin, budgetMax } = parseBudget(budgetText);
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

  await wait(2500);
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

    chrome.runtime.sendMessage({ type: 'SCRAPE_DONE', skill });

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
