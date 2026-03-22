if (typeof importScripts === 'function') {
  importScripts('../shared/ext-api.js');
}
if (typeof globalThis.FAExt === 'undefined') {
  throw new Error('FAExt missing');
}

const API_BASE = 'http://localhost:3000';
const draining = new Map();

/** Timeout fetch without AbortSignal.timeout (Firefox < 103). */
async function fetchWithTimeout(url, opts, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, Object.assign({}, opts, { signal: ctrl.signal }));
  } finally {
    clearTimeout(t);
  }
}

/**
 * Health for dashboard: run from background so host_permissions apply reliably
 * and we avoid extension-page fetch quirks.
 */
async function runHealthCheck() {
  const out = {
    backendOk: false,
    ollamaOk: false,
    backendDetail: '',
    ollamaDetail: '',
  };
  const timeoutMs = 5000;

  for (const base of ['http://127.0.0.1:3000', 'http://localhost:3000']) {
    try {
      const res = await fetchWithTimeout(`${base}/health`, { method: 'GET' }, timeoutMs);
      if (!res.ok) {
        out.backendDetail = `${base} HTTP ${res.status}`;
        continue;
      }
      out.backendOk = true;
      out.backendDetail = base;
      try {
        const data = await res.json();
        out.ollamaOk = !!data.ollamaOk;
        out.ollamaDetail = data.ollamaDetail || (data.ollamaOk ? 'connected' : 'offline');
      } catch (_) {
        out.ollamaDetail = 'backend /health did not return JSON';
      }
      break;
    } catch (e) {
      out.backendDetail = String(e?.message || e).slice(0, 120);
    }
  }

  if (!out.backendOk) {
    out.ollamaDetail = 'cannot check (backend offline)';
  }

  return out;
}

function log(...a) { console.log('[FA bg]', ...a); }

function parseSkills(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    .split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
}

function normalizeSiteBase(raw) {
  const s = String(raw || '').trim().replace(/\/$/, '');
  if (/freelancer\.com/i.test(s)) return 'https://www.freelancer.com';
  if (/freelancer\.in/i.test(s)) return 'https://www.freelancer.in';
  return 'https://www.freelancer.com';
}

// ═══════════════════════════════════════
//  TAB STATE (broadcast to dashboard)
// ═══════════════════════════════════════

const tabStates = {};

function setTabState(tabId, patch) {
  if (!tabStates[tabId]) {
    tabStates[tabId] = { tabId, skill: '', state: 'idle', detail: '', ts: Date.now(), refreshAt: 0, projectsScraped: 0, projectsQueued: 0, refreshCount: 0 };
  }
  Object.assign(tabStates[tabId], patch, { ts: Date.now() });
}

function getTabStatesArray() {
  return Object.values(tabStates);
}

// ═══════════════════════════════════════
//  STORAGE
// ═══════════════════════════════════════

async function loadMaps() {
  const d = await FAExt.storageSession.get(['skillToTab', 'tabToSkill', 'tabOrigin']);
  return { skillToTab: d.skillToTab || {}, tabToSkill: d.tabToSkill || {}, tabOrigin: d.tabOrigin || {} };
}

async function saveMaps(s2t, t2s, tOrig) {
  await FAExt.storageSession.set({ skillToTab: s2t, tabToSkill: t2s, tabOrigin: tOrig });
}

function pendingKey(id) { return `pending_${id}`; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function waitForTabLoadComplete(tabId, timeoutMs) {
  return new Promise(resolve => {
    let done2 = false;
    const finish = () => { if (done2) return; done2 = true; FAExt.tabs.onUpdated.removeListener(onUp); clearTimeout(tm); resolve(); };
    const onUp = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
    const tm = setTimeout(finish, timeoutMs || 90000);
    FAExt.tabs.onUpdated.addListener(onUp);
  });
}

// ═══════════════════════════════════════
//  DRAIN LOOP
// ═══════════════════════════════════════

async function startDrain(tabId, skill) {
  if (draining.get(tabId)) return;
  draining.set(tabId, true);
  setTabState(tabId, { state: 'draining', detail: 'Fetching next project from queue...' });
  log('startDrain tab', tabId, 'skill', skill);

  try {
    const url = `${API_BASE}/api/queue/${encodeURIComponent(skill)}/next`;
    const res = await fetch(url);
    const data = await res.json();

    if (data.empty || !data.url) {
      log('Queue empty for', skill);
      setTabState(tabId, { state: 'queue_empty', detail: 'Queue empty, waiting for next scrape cycle' });
      draining.delete(tabId);
      setTimeout(() => startDrain(tabId, skill), 20000);
      return;
    }

    log('Navigating tab', tabId, 'to', data.url);
    setTabState(tabId, { state: 'bidding', detail: 'Opening project: ' + (data.title || data.url).slice(0, 80) });

    await FAExt.storageSession.set({
      [pendingKey(tabId)]: { projectId: data.id, bidId: data.bidId, skill: data.skill || skill },
    });
    await FAExt.tabs.update(tabId, { url: data.url, active: true });
    await waitForTabLoadComplete(tabId, 90000);
    await sleep(1500);
    setTabState(tabId, { state: 'bidding', detail: 'Bidder script running...' });
  } catch (e) {
    console.error('[FA bg] startDrain error:', e);
    setTabState(tabId, { state: 'error', detail: String(e).slice(0, 120) });
    draining.delete(tabId);
    setTimeout(() => startDrain(tabId, skill), 15000);
    return;
  }
  draining.delete(tabId);
}

// ═══════════════════════════════════════
//  MESSAGE HANDLERS
// ═══════════════════════════════════════

async function handleScrapeDone(skill, count, attempt) {
  const s = String(skill || '').trim();
  if (!s) return;
  attempt = attempt || 0;
  const { skillToTab } = await loadMaps();
  const tabId = skillToTab[s];
  if (tabId != null) {
    setTabState(tabId, {
      state: 'scraped',
      detail: (count || 0) + ' projects ingested',
      projectsScraped: (tabStates[tabId]?.projectsScraped || 0) + (count || 0),
    });
    void startDrain(tabId, s);
    return;
  }
  if (attempt < 30) {
    setTimeout(() => void handleScrapeDone(s, count, attempt + 1), 500);
  } else {
    console.error('[FA bg] SCRAPE_DONE: no tab mapping for', s);
  }
}

async function runStart(msg) {
  const skills = parseSkills(msg.skillsText);
  const siteBase = normalizeSiteBase(msg.siteBase);
  log('START', { skillCount: skills.length, siteBase });

  if (skills.length === 0) return { ok: true, count: 0, skillsParsed: 0 };

  const prev = await loadMaps();
  const s2t = { ...(prev.skillToTab || {}) };
  const t2s = { ...(prev.tabToSkill || {}) };
  const tOrig = { ...(prev.tabOrigin || {}) };
  let created = 0;

  for (const skill of skills) {
    const s = skill.trim();
    if (!s) continue;
    const searchUrl = `${siteBase}/search/projects/?q=${encodeURIComponent(s)}`;
    log('Creating tab:', s, '→', searchUrl);
    const tab = await FAExt.tabs.create({ url: searchUrl, active: false });
    log('Tab created:', tab.id);
    s2t[s] = tab.id;
    t2s[String(tab.id)] = s;
    tOrig[String(tab.id)] = siteBase;
    setTabState(tab.id, { skill: s, state: 'loading', detail: 'Search page loading...' });
    created++;

    verifyContentScript(tab.id, s);
  }

  await saveMaps(s2t, t2s, tOrig);
  log('Maps saved,', created, 'tabs created');
  await sleep(600);
  return { ok: true, count: created, skillsParsed: skills.length };
}

async function runOpenDashboard() {
  await FAExt.tabs.create({ url: FAExt.runtime.getURL('dashboard/dashboard.html'), active: true });
  return { ok: true };
}

async function runBidDone(msg) {
  const tabId = msg.tabId;
  log('BID_DONE tab', tabId);
  const { tabToSkill } = await loadMaps();
  const skill = tabToSkill[String(tabId)];
  await FAExt.storageSession.remove(pendingKey(tabId));
  if (skill != null) {
    setTabState(tabId, { state: 'bid_complete', detail: 'Bid submitted, getting next project...' });
    await sleep(2000);
    void startDrain(tabId, skill);
  }
  return { ok: true };
}

async function runBidError(msg) {
  const tabId = msg.tabId;
  log('BID_ERROR tab', tabId, msg.error);
  const { tabToSkill } = await loadMaps();
  const skill = tabToSkill[String(tabId)];
  await FAExt.storageSession.remove(pendingKey(tabId));
  if (skill != null) {
    setTabState(tabId, { state: 'error', detail: 'Bid error: ' + String(msg.error || '').slice(0, 100) });
    await sleep(3000);
    void startDrain(tabId, skill);
  }
  return { ok: true };
}

function handleScrapeStatus(msg) {
  const tabId = msg.tabId;
  if (tabId != null) {
    const patch = {
      state: msg.state || 'scraping',
      detail: msg.detail || '',
      refreshAt: msg.refreshAt || 0,
      projectsScraped: msg.projectsScraped || tabStates[tabId]?.projectsScraped || 0,
    };
    if (typeof msg.refreshCount === 'number') patch.refreshCount = msg.refreshCount;
    setTabState(tabId, patch);
  }
}

/**
 * After a tab finishes loading, verify the content script is running.
 * If it isn't (NGSW or other issue), inject scripts manually.
 */
async function verifyContentScript(tabId, skill) {
  try {
    await waitForTabLoadComplete(tabId, 60000);
    await sleep(3000);

    let alive = false;
    try {
      const results = await FAExt.tabs.executeScript(tabId, {
        code: '!!window.FreelancerDOM && !!window.FAExt',
      });
      alive = results && results[0] === true;
    } catch (_) {}

    if (!alive) {
      log('Content script NOT detected in tab', tabId, '— injecting manually');
      setTabState(tabId, { state: 'loading', detail: 'Injecting scripts manually...' });
      try {
        await FAExt.tabs.executeScript(tabId, { file: 'shared/ext-api.js' });
        await FAExt.tabs.executeScript(tabId, { file: 'content/freelancer-dom.js' });
        await FAExt.tabs.executeScript(tabId, { file: 'content/scraper.js' });
        log('Manually injected content scripts into tab', tabId);
      } catch (e) {
        log('Manual injection failed for tab', tabId, e?.message || e);
        setTabState(tabId, { state: 'error', detail: 'Script injection failed: ' + String(e?.message || e).slice(0, 80) });
      }
    } else {
      log('Content script confirmed alive in tab', tabId);
    }
  } catch (e) {
    log('verifyContentScript error tab', tabId, e);
  }
}

/**
 * Run DOM diagnostics in a tab via tabs.executeScript.
 * Works even when content scripts fail to inject.
 */
async function runTabDiag(tabId) {
  try {
    const tab = await FAExt.tabs.get(tabId);
    const url = tab?.url || '(unknown)';
    const title = tab?.title || '';
    const status = tab?.status || '';

    let dom = null;
    try {
      const results = await FAExt.tabs.executeScript(tabId, {
        code: `(function(){
          try {
            var d = {
              url: location.href,
              readyState: document.readyState,
              bodyLen: (document.body && document.body.innerHTML || '').length,
              hasFreelancerDOM: !!window.FreelancerDOM,
              hasFAExt: !!window.FAExt,
              jobSearchCard: document.querySelectorAll('.JobSearchCard-item').length,
              pvpLinks: document.querySelectorAll('a[fltrackinglabel="RedirectToPVP"]').length,
              flContestCard: document.querySelectorAll('fl-project-contest-card').length,
              projectLinks: document.querySelectorAll('a[href*="/projects/"]').length,
              allLinks: document.querySelectorAll('a[href]').length,
              hasAppRoot: !!document.querySelector('app-root'),
              bodyText: (document.body && document.body.innerText || '').slice(0,300)
            };
            return JSON.stringify(d);
          } catch(e) { return JSON.stringify({error: String(e)}); }
        })()`,
      });
      if (results && results[0]) {
        dom = JSON.parse(results[0]);
      }
    } catch (e) {
      dom = { error: 'executeScript failed: ' + String(e?.message || e).slice(0, 120) };
    }

    return { tabUrl: url, tabTitle: title, tabStatus: status, dom };
  } catch (e) {
    return { error: 'tabs.get failed: ' + String(e?.message || e).slice(0, 120) };
  }
}

FAExt.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'WHOAMI') {
    return Promise.resolve({ tabId: sender.tab?.id ?? null });
  }
  if (msg?.type === 'START') {
    return runStart(msg).catch(e => ({ ok: false, error: String(e) }));
  }
  if (msg?.type === 'OPEN_DASHBOARD') {
    return runOpenDashboard().catch(e => ({ ok: false, error: String(e) }));
  }
  if (msg?.type === 'SCRAPE_DONE') {
    void handleScrapeDone(msg.skill, msg.count);
    return Promise.resolve({ ok: true });
  }
  if (msg?.type === 'SCRAPE_STATUS') {
    handleScrapeStatus(msg);
    return Promise.resolve({ ok: true });
  }
  if (msg?.type === 'BID_DONE' || msg?.type === 'BID_CANCELLED') {
    return runBidDone(msg).catch(e => ({ ok: false, error: String(e) }));
  }
  if (msg?.type === 'BID_ERROR') {
    return runBidError(msg).catch(e => ({ ok: false, error: String(e) }));
  }
  if (msg?.type === 'GET_TAB_STATES') {
    return Promise.resolve({ tabs: getTabStatesArray() });
  }
  if (msg?.type === 'DIAG_TAB') {
    const tid = msg.tabId;
    if (tid == null) return Promise.resolve({ error: 'no tabId' });
    return runTabDiag(tid).catch(e => ({ error: String(e) }));
  }
  if (msg?.type === 'DIAG_ALL_TABS') {
    return (async () => {
      const { skillToTab } = await loadMaps();
      const results = {};
      for (const [skill, tid] of Object.entries(skillToTab)) {
        results[skill] = await runTabDiag(tid);
      }
      return { results };
    })().catch(e => ({ error: String(e) }));
  }
  if (msg?.type === 'GET_HEALTH') {
    return runHealthCheck().catch((e) => ({
      backendOk: false,
      ollamaOk: false,
      backendDetail: String(e),
      ollamaDetail: String(e),
    }));
  }
  return false;
});

log('Service worker loaded');
