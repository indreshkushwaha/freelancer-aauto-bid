/* Chrome MV3 service worker: load shim here. Firefox MV2 loads shared/ext-api.js via manifest background.scripts first. */
if (typeof importScripts === 'function') {
  importScripts('../shared/ext-api.js');
}
if (typeof globalThis.FAExt === 'undefined') {
  throw new Error('FAExt missing: ensure shared/ext-api.js is loaded (Chrome: importScripts; Firefox: manifest background.scripts)');
}

const API_BASE = 'http://localhost:3000';

const draining = new Map();

function parseSkills(text) {
  return text
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function loadMaps() {
  const data = await FAExt.storageSession.get(['skillToTab', 'tabToSkill']);
  return {
    skillToTab: data.skillToTab || {},
    tabToSkill: data.tabToSkill || {},
  };
}

async function saveMaps(skillToTab, tabToSkill) {
  await FAExt.storageSession.set({ skillToTab, tabToSkill });
}

function pendingKey(tabId) {
  return `pending_${tabId}`;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Wait until tab reports status complete after navigation (avoids racing the bidder script). */
function waitForTabLoadComplete(tabId, timeoutMs = 90000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) {
        return;
      }
      settled = true;
      FAExt.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') {
        done();
      }
    };
    const timer = setTimeout(done, timeoutMs);
    FAExt.tabs.onUpdated.addListener(onUpdated);
  });
}

async function drainLoop(tabId, skill) {
  if (draining.get(tabId)) {
    return;
  }
  draining.set(tabId, true);
  try {
    const url = `${API_BASE}/api/queue/${encodeURIComponent(skill)}/next`;
    const res = await fetch(url);
    const data = await res.json();
    if (data.empty || !data.url) {
      setTimeout(() => {
        draining.delete(tabId);
        drainLoop(tabId, skill);
      }, 15000);
      return;
    }
    await FAExt.storageSession.set({
      [pendingKey(tabId)]: {
        projectId: data.id,
        bidId: data.bidId,
        skill: data.skill || skill,
      },
    });
    await FAExt.tabs.update(tabId, { url: data.url, active: true });
    await waitForTabLoadComplete(tabId, 90000);
    await sleep(800);
  } catch (e) {
    console.error('[FA] drainLoop', e);
    setTimeout(() => {
      draining.delete(tabId);
      drainLoop(tabId, skill);
    }, 15000);
  } finally {
    draining.delete(tabId);
  }
}

/**
 * SCRAPE_DONE can arrive before START finishes persisting skillToTab (race). Retry briefly.
 */
async function handleScrapeDone(skill, attempt = 0) {
  const s = String(skill || '').trim();
  if (!s) {
    return;
  }
  const { skillToTab } = await loadMaps();
  const tabId = skillToTab[s];
  if (tabId != null) {
    void drainLoop(tabId, s);
    return;
  }
  if (attempt < 30) {
    setTimeout(() => void handleScrapeDone(s, attempt + 1), 400);
  } else {
    console.error(
      '[FA] SCRAPE_DONE: no tab for skill after retries:',
      s,
      'mapped:',
      Object.keys(skillToTab),
    );
  }
}

FAExt.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'WHOAMI') {
    sendResponse({ tabId: sender.tab?.id ?? null });
    return true;
  }
  if (msg?.type === 'START') {
    const skills = parseSkills(msg.skillsText || '');
    (async () => {
      try {
        const prev = await loadMaps();
        const skillToTab = { ...(prev.skillToTab || {}) };
        const tabToSkill = { ...(prev.tabToSkill || {}) };
        for (const skill of skills) {
          const s = skill.trim();
          if (!s) {
            continue;
          }
          const searchUrl = `https://www.freelancer.in/search/projects?projectLanguages=en&q=${encodeURIComponent(s)}`;
          const tab = await FAExt.tabs.create({ url: searchUrl, active: false });
          skillToTab[s] = tab.id;
          tabToSkill[String(tab.id)] = s;
        }
        await saveMaps(skillToTab, tabToSkill);
        /* Let storage commit before any scraper posts SCRAPE_DONE */
        await sleep(600);
        sendResponse({ ok: true, count: skills.length });
      } catch (e) {
        console.error('[FA] START', e);
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true;
  }
  if (msg?.type === 'OPEN_DASHBOARD') {
    (async () => {
      try {
        const url = FAExt.runtime.getURL('dashboard/dashboard.html');
        await FAExt.tabs.create({ url, active: true });
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true;
  }
  if (msg?.type === 'SCRAPE_DONE' && msg.skill) {
    void handleScrapeDone(msg.skill);
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === 'BID_DONE' || msg?.type === 'BID_CANCELLED') {
    (async () => {
      const tabId = msg.tabId;
      const { tabToSkill } = await loadMaps();
      const skill = tabToSkill[String(tabId)];
      await FAExt.storageSession.remove(pendingKey(tabId));
      if (skill != null) {
        const searchUrl = `https://www.freelancer.in/search/projects?projectLanguages=en&q=${encodeURIComponent(skill)}`;
        await FAExt.tabs.update(tabId, { url: searchUrl });
        await waitForTabLoadComplete(tabId, 90000);
        await sleep(600);
      }
    })();
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === 'BID_ERROR') {
    (async () => {
      const tabId = msg.tabId;
      const { tabToSkill } = await loadMaps();
      const skill = tabToSkill[String(tabId)];
      await FAExt.storageSession.remove(pendingKey(tabId));
      if (skill != null) {
        drainLoop(tabId, skill);
      }
    })();
    sendResponse({ ok: true });
    return true;
  }
  return false;
});
