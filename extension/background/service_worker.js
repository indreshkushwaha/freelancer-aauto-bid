const API_BASE = 'http://localhost:3000';

const draining = new Map();

function parseSkills(text) {
  return text
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function loadMaps() {
  const data = await chrome.storage.session.get(['skillToTab', 'tabToSkill']);
  return {
    skillToTab: data.skillToTab || {},
    tabToSkill: data.tabToSkill || {},
  };
}

async function saveMaps(skillToTab, tabToSkill) {
  await chrome.storage.session.set({ skillToTab, tabToSkill });
}

function pendingKey(tabId) {
  return `pending_${tabId}`;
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
    await chrome.storage.session.set({
      [pendingKey(tabId)]: {
        projectId: data.id,
        bidId: data.bidId,
        skill: data.skill || skill,
      },
    });
    await chrome.tabs.update(tabId, { url: data.url, active: true });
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

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'WHOAMI') {
    sendResponse({ tabId: sender.tab?.id ?? null });
    return true;
  }
  if (msg?.type === 'START') {
    const skills = parseSkills(msg.skillsText || '');
    (async () => {
      const skillToTab = {};
      const tabToSkill = {};
      for (const skill of skills) {
        const searchUrl = `https://www.freelancer.in/search/projects?projectLanguages=en&q=${encodeURIComponent(skill)}`;
        const tab = await chrome.tabs.create({ url: searchUrl, active: false });
        skillToTab[skill] = tab.id;
        tabToSkill[String(tab.id)] = skill;
      }
      await saveMaps(skillToTab, tabToSkill);
    })();
    sendResponse({ ok: true, count: skills.length });
    return true;
  }
  if (msg?.type === 'SCRAPE_DONE' && msg.skill) {
    (async () => {
      const { skillToTab } = await loadMaps();
      const tabId = skillToTab[msg.skill];
      if (tabId != null) {
        drainLoop(tabId, msg.skill);
      }
    })();
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === 'BID_DONE' || msg?.type === 'BID_CANCELLED') {
    (async () => {
      const tabId = msg.tabId;
      const { tabToSkill } = await loadMaps();
      const skill = tabToSkill[String(tabId)];
      await chrome.storage.session.remove(pendingKey(tabId));
      if (skill != null) {
        const searchUrl = `https://www.freelancer.in/search/projects?projectLanguages=en&q=${encodeURIComponent(skill)}`;
        await chrome.tabs.update(tabId, { url: searchUrl });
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
      await chrome.storage.session.remove(pendingKey(tabId));
      if (skill != null) {
        drainLoop(tabId, skill);
      }
    })();
    sendResponse({ ok: true });
    return true;
  }
  return false;
});
