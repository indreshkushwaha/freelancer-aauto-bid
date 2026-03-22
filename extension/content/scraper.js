const API_BASE = 'http://localhost:3000';

function getSkillFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return decodeURIComponent((params.get('q') || '').trim());
}

let myTabId = null;
let refreshCount = 0;

async function sendStatus(state, detail, extra) {
  try {
    await FAExt.sendMessage(Object.assign(
      { type: 'SCRAPE_STATUS', tabId: myTabId, state, detail, refreshCount },
      extra || {},
    ));
  } catch (_) {}
}

function domDiagnostics() {
  return {
    url: location.href,
    readyState: document.readyState,
    title: document.title.slice(0, 80),
    hasBody: !!document.body,
    bodyLen: (document.body?.innerHTML || '').length,
    bodyTextLen: (document.body?.innerText || '').length,
    hasAppRoot: !!document.querySelector('app-root'),
    jobSearchCardItem: document.querySelectorAll('.JobSearchCard-item').length,
    jobSearchCardInner: document.querySelectorAll('.JobSearchCard-item-inner').length,
    dataProjectCard: document.querySelectorAll('[data-project-card]').length,
    redirectToPVP: document.querySelectorAll('a[fltrackinglabel="RedirectToPVP"]').length,
    flProjectContestCard: document.querySelectorAll('fl-project-contest-card').length,
    projectCardClass: document.querySelectorAll('.ProjectCard').length,
    aHrefProjects: document.querySelectorAll('a[href*="/projects/"]').length,
    aHrefProject: document.querySelectorAll('a[href*="/project/"]').length,
    allAnchors: document.querySelectorAll('a[href]').length,
    h2TitleText: document.querySelectorAll('h2.Title-text').length,
    headingLink: document.querySelectorAll('a.JobSearchCard-primary-heading-link').length,
    projectSearchContent: !!document.querySelector('.ProjectSearch-content'),
    projectList: !!document.querySelector('#project-list'),
  };
}

function scrapeProjects() {
  const FA = window.FreelancerDOM;
  if (!FA) { console.error('[FA scraper] FreelancerDOM missing'); return []; }
  const cards = FA.collectSearchProjectCards();
  console.log('[FA scraper] Cards found:', cards.length);
  const projects = [];
  const urls = new Set();
  for (const card of cards) {
    const href = card.link.getAttribute('href') || card.link.href;
    if (!FA.isProjectJobUrl(href)) continue;
    const url = card.url || new URL(href, location.origin).href.split('?')[0];
    if (urls.has(url)) continue;
    urls.add(url);
    const title = FA.extractCardTitle(card.root, card.link);
    const budgetText = (card.root.textContent || '').trim();
    const { budgetMin, budgetMax } = FA.parseBudgetFromCardText(budgetText);
    projects.push({ url, title, budgetMin, budgetMax });
  }
  console.log('[FA scraper] Unique projects:', projects.length);
  return projects;
}

function scheduleReload(ms, diagDetail) {
  const at = Date.now() + ms;
  const label = 'Reload in ' + Math.round(ms / 1000) + 's' + (diagDetail ? ' | ' + diagDetail : '');
  void sendStatus('waiting_reload', label, { refreshAt: at });
  setTimeout(() => {
    const u = new URL(location.href);
    u.searchParams.delete('ngsw-bypass');
    u.searchParams.delete('w');
    u.searchParams.delete('redirect-times');
    window.location.href = u.href;
  }, ms);
}

async function waitForCards(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let polls = 0;
  const FA = window.FreelancerDOM;
  while (Date.now() < deadline) {
    polls++;
    const cards = FA.collectSearchProjectCards();
    if (cards.length > 0) {
      console.log('[FA scraper] Found', cards.length, 'cards after', polls, 'polls');
      return cards.length;
    }
    const text = document.body ? document.body.innerText.slice(0, 5000) : '';
    if (/no projects matching|no results found|0\s+projects found/i.test(text)) {
      return 0;
    }
    if (polls % 5 === 0) {
      const diag = domDiagnostics();
      console.log('[FA scraper] Poll #' + polls, JSON.stringify(diag));
      void sendStatus('scraping', 'Poll #' + polls + ': JobSearchCard=' + diag.jobSearchCardItem +
        ' PVP=' + diag.redirectToPVP + ' /projects/=' + diag.aHrefProjects +
        ' links=' + diag.allAnchors + ' bodyLen=' + diag.bodyLen);
    }
    await new Promise(r => setTimeout(r, 800));
  }
  return 0;
}

(async function main() {
  const skill = getSkillFromUrl();
  console.log('[FA scraper] ===== START =====');
  console.log('[FA scraper] URL:', location.href);
  console.log('[FA scraper] Skill:', JSON.stringify(skill));

  if (!skill) {
    console.warn('[FA scraper] No skill in URL');
    return;
  }

  const FA = window.FreelancerDOM;
  if (!FA) { console.error('[FA scraper] FreelancerDOM NOT LOADED'); return; }
  if (!globalThis.FAExt) { console.error('[FA scraper] FAExt NOT LOADED'); return; }

  try {
    const whoami = await FAExt.sendMessage({ type: 'WHOAMI' });
    myTabId = whoami?.tabId ?? null;
  } catch (_) {}

  try {
    const stored = await FAExt.storageSession.get('refreshCount_' + myTabId);
    refreshCount = (stored['refreshCount_' + myTabId] || 0) + 1;
    await FAExt.storageSession.set({ ['refreshCount_' + myTabId]: refreshCount });
  } catch (_) { refreshCount = 1; }

  console.log('[FA scraper] Tab:', myTabId, '| Refresh #' + refreshCount);

  const diag = domDiagnostics();
  console.log('[FA scraper] Initial DOM diagnostics:', JSON.stringify(diag, null, 2));
  void sendStatus('scraping', 'Initial: JobSearchCard=' + diag.jobSearchCardItem +
    ' PVP=' + diag.redirectToPVP + ' /projects/=' + diag.aHrefProjects +
    ' bodyLen=' + diag.bodyLen);

  const cardCount = await waitForCards(45000);

  const finalDiag = domDiagnostics();
  console.log('[FA scraper] Final DOM diagnostics:', JSON.stringify(finalDiag, null, 2));

  if (cardCount === 0) {
    const diagStr = 'Cards=0 JSC=' + finalDiag.jobSearchCardItem +
      ' PVP=' + finalDiag.redirectToPVP + ' flCC=' + finalDiag.flProjectContestCard +
      ' /proj/=' + finalDiag.aHrefProjects + ' links=' + finalDiag.allAnchors +
      ' body=' + finalDiag.bodyLen + ' appRoot=' + finalDiag.hasAppRoot;
    void sendStatus('error', diagStr);
    console.log('[FA scraper] Body text sample:', (document.body?.innerText || '').slice(0, 1500));

    const sampleLinks = [...document.querySelectorAll('a[href]')].slice(0, 20)
      .map(a => a.getAttribute('href')).filter(Boolean);
    console.log('[FA scraper] Sample links on page:', sampleLinks);

    try { await FAExt.sendMessage({ type: 'SCRAPE_DONE', skill, count: 0 }); } catch (_) {}
    scheduleReload(30000, diagStr);
    return;
  }

  const projects = scrapeProjects();
  if (projects.length === 0) {
    console.warn('[FA scraper] Cards detected but scrapeProjects returned 0');
    try { await FAExt.sendMessage({ type: 'SCRAPE_DONE', skill, count: 0 }); } catch (_) {}
    scheduleReload(30000, 'Cards found but 0 valid projects');
    return;
  }

  await ingestProjects(skill, projects);
})();

async function ingestProjects(skill, projects) {
  void sendStatus('ingesting', 'Sending ' + projects.length + ' projects to backend...');
  try {
    const res = await fetch(`${API_BASE}/api/queue/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skill, projects }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      void sendStatus('error', 'Backend error ' + res.status + ': ' + errText.slice(0, 80));
      scheduleReload(30000);
      return;
    }
    const data = await res.json().catch(() => ({}));
    const newCount = typeof data.newCount === 'number' ? data.newCount : 0;
    console.log('[FA scraper] Ingested. New:', newCount, '/ Sent:', projects.length);

    void sendStatus('scraped', newCount + ' new queued (' + projects.length + ' sent)', { projectsScraped: projects.length });
    await FAExt.sendMessage({ type: 'SCRAPE_DONE', skill, count: newCount });
    scheduleReload(newCount > 0 ? 120000 : 60000, newCount + ' new / ' + projects.length + ' total');
  } catch (e) {
    console.error('[FA scraper] Ingest error:', e);
    void sendStatus('error', 'Error: ' + String(e).slice(0, 100));
    scheduleReload(30000, 'Ingest error');
  }
}
