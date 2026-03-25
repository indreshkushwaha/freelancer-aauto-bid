const API_BASE = 'http://localhost:3000';

async function getTabId() {
  const r = await FAExt.sendMessage({ type: 'WHOAMI' });
  return r?.tabId ?? null;
}

async function getPending(tabId) {
  const key = `pending_${tabId}`;
  const data = await FAExt.storageSession.get(key);
  return data[key] || null;
}

async function clearPending(tabId) {
  const key = `pending_${tabId}`;
  await FAExt.storageSession.remove(key);
}

function scrapeDescription() {
  const FA = window.FreelancerDOM;
  const root = FA ? FA.findProjectDescriptionRoot() : document.querySelector('main');
  const t = (root?.innerText || '').trim();
  if (t.length > 80) {
    return t.slice(0, 8000);
  }
  return (document.body?.innerText || '').trim().slice(0, 8000);
}

function scrapeBudgetMax() {
  const FA = window.FreelancerDOM;
  if (FA && typeof FA.scrapeBudgetMaxFromProjectPage === 'function') {
    return FA.scrapeBudgetMaxFromProjectPage();
  }
  const text = document.body?.innerText || '';
  const m = text.match(/[\d,.]+/g);
  if (!m || m.length === 0) {
    return 100;
  }
  const nums = m.map((x) => parseFloat(x.replace(/,/g, ''))).filter((n) => !Number.isNaN(n));
  if (nums.length === 0) {
    return 100;
  }
  return Math.max(...nums);
}

/** Skill tags on project page (must match data/skills.txt via backend). */
function scrapeProjectSkills() {
  const els = document.querySelectorAll('[fltrackinglabel="ProjectSkillTag"]');
  const seen = {};
  const out = [];
  els.forEach((el) => {
    const t = (el.textContent || '').trim().replace(/\s+/g, ' ');
    if (t && !seen[t]) {
      seen[t] = true;
      out.push(t);
    }
  });
  return out;
}

async function validateSkillsWhitelist(tags) {
  const res = await fetch(`${API_BASE}/api/skills/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ skills: tags }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(t || res.statusText);
  }
  return res.json();
}

function showOverlay(draftText, bidAmount, onCancel, onCommit) {
  const existing = document.getElementById('fa-overlay');
  if (existing) {
    existing.remove();
  }
  const root = document.createElement('div');
  root.id = 'fa-overlay';
  root.innerHTML = `
    <div class="fa-box">
      <h3>Auto-bid in <span id="fa-countdown">10</span>s</h3>
      <pre class="fa-draft"></pre>
      <p class="fa-amount"></p>
      <button type="button" id="fa-undo">Cancel</button>
    </div>
  `;
  const style = document.createElement('style');
  style.textContent = `
    #fa-overlay{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:2147483647;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif}
    .fa-box{background:#fff;color:#111;padding:20px;max-width:560px;max-height:80vh;overflow:auto;border-radius:8px;box-shadow:0 8px 32px rgba(0,0,0,.3)}
    .fa-draft{white-space:pre-wrap;font-size:13px;background:#f6f6f6;padding:12px;border-radius:6px}
    #fa-undo{margin-top:12px;padding:8px 16px;font-size:14px;cursor:pointer}
  `;
  document.documentElement.appendChild(style);
  document.body.appendChild(root);
  root.querySelector('.fa-draft').textContent = draftText;
  root.querySelector('.fa-amount').textContent = `Bid amount: ${bidAmount}`;
  let left = 10;
  const span = root.querySelector('#fa-countdown');
  const tick = setInterval(() => {
    left -= 1;
    span.textContent = String(left);
    if (left <= 0) {
      clearInterval(tick);
      root.remove();
      style.remove();
      onCommit();
    }
  }, 1000);
  root.querySelector('#fa-undo').onclick = () => {
    clearInterval(tick);
    root.remove();
    style.remove();
    onCancel();
  };
}

async function patchStatus(projectId, stage, message) {
  try {
    await fetch(`${API_BASE}/api/bids/project/${encodeURIComponent(projectId)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage, message }),
    });
  } catch (e) {
    console.error('[FA bidder] patchStatus failed:', e);
  }
}

async function postDraft(projectId, description, budgetMax) {
  const res = await fetch(`${API_BASE}/api/bids/project/${encodeURIComponent(projectId)}/draft`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ description, budgetMax }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(t || res.statusText);
  }
  return res.json();
}

async function trySubmitBid(draftText, bidAmount) {
  const FA = window.FreelancerDOM;
  if (!FA) {
    throw new Error('FreelancerDOM not loaded');
  }

  console.log('[FA bidder] Waiting for bid form...');
  await FA.waitForBidFormReady(90000);
  console.log('[FA bidder] Bid form ready');

  const formRoot = FA.getBidFormRoot();
  const ta = FA.findProposalTextarea(formRoot);
  const amount = FA.findBidAmountInput(formRoot);

  if (ta && typeof ta.scrollIntoView === 'function') {
    ta.scrollIntoView({ block: 'center', behavior: 'instant' });
    await FA.wait(300);
  }

  if (ta) {
    console.log('[FA bidder] Filling proposal textarea');
    FA.setNativeValue(ta, draftText);
    await FA.wait(250);
  } else {
    console.warn('[FA bidder] No textarea found');
  }

  if (amount) {
    if (typeof amount.scrollIntoView === 'function') {
      amount.scrollIntoView({ block: 'center', behavior: 'instant' });
      await FA.wait(200);
    }
    console.log('[FA bidder] Setting bid amount:', bidAmount);
    FA.setNativeValue(amount, String(bidAmount));
    await FA.wait(300);
  } else {
    console.warn('[FA bidder] No amount input found');
  }

  console.log('[FA bidder] Waiting for Place Bid button...');
  await FA.waitForPlaceBidButtonReady(35000);
  const btn = FA.findPlaceBidButton(formRoot);
  if (!btn) {
    console.warn('[FA bidder] Place Bid button not found after wait');
    return;
  }
  if (typeof btn.scrollIntoView === 'function') {
    btn.scrollIntoView({ block: 'center', behavior: 'instant' });
    await FA.wait(250);
  }
  await FA.wait(200);
  console.log('[FA bidder] Clicking Place Bid');
  btn.click();
  await FA.wait(500);
}

(async function main() {
  console.log('[FA bidder] Started on', location.href);

  if (!globalThis.FAExt) {
    console.error('[FA bidder] FAExt not loaded');
    return;
  }

  const tabId = await getTabId();
  console.log('[FA bidder] Tab ID:', tabId);
  if (tabId == null) {
    console.warn('[FA bidder] Could not get tab ID');
    return;
  }

  const pending = await getPending(tabId);
  console.log('[FA bidder] Pending data:', JSON.stringify(pending));
  if (!pending?.projectId) {
    console.log('[FA bidder] No pending project for this tab, exiting');
    return;
  }
  const projectId = pending.projectId;

  const FA = window.FreelancerDOM;
  if (!FA) {
    console.error('[FA bidder] FreelancerDOM not loaded');
    return;
  }

  try {
    console.log('[FA bidder] Waiting for project details to load...');
    try {
      await FA.waitForProjectDetailsReady(90000);
      console.log('[FA bidder] Project details ready');
    } catch (e) {
      console.warn('[FA bidder] waitForProjectDetailsReady timed out:', e.message);
    }

    const description = scrapeDescription();
    const budgetMax = scrapeBudgetMax();
    console.log('[FA bidder] Description length:', description.length, '| Budget max:', budgetMax);

    const projectSkills = scrapeProjectSkills();
    console.log('[FA bidder] Project skills on page:', projectSkills);
    let validation;
    try {
      validation = await validateSkillsWhitelist(projectSkills);
    } catch (e) {
      console.error('[FA bidder] Skills validation request failed:', e);
      await patchStatus(projectId, 'cancelled', 'Skills validation request failed');
      await clearPending(tabId);
      void FAExt.sendMessage({ type: 'BID_ERROR', tabId, error: String(e) });
      return;
    }
    if (!validation.ok) {
      const msg = 'Skills not in whitelist: ' + (validation.missing || []).join(', ');
      console.warn('[FA bidder] Skip bid —', msg);
      await patchStatus(projectId, 'cancelled', msg.slice(0, 200));
      await clearPending(tabId);
      void FAExt.sendMessage({ type: 'BID_DONE', tabId });
      return;
    }

    console.log('[FA bidder] Requesting draft from backend for project:', projectId);
    const { draftText, bidAmount } = await postDraft(projectId, description, budgetMax);
    console.log('[FA bidder] Got draft, length:', draftText?.length, '| Bid amount:', bidAmount);

    await patchStatus(projectId, 'pending_submit', 'Countdown before submit');

    showOverlay(
      draftText,
      bidAmount,
      async () => {
        console.log('[FA bidder] User cancelled bid');
        await patchStatus(projectId, 'cancelled', 'User cancelled in overlay');
        await clearPending(tabId);
        void FAExt.sendMessage({ type: 'BID_CANCELLED', tabId });
      },
      async () => {
        try {
          console.log('[FA bidder] Countdown finished, submitting bid...');
          await trySubmitBid(draftText, bidAmount);
          await patchStatus(projectId, 'submitted', 'Bid form submitted from extension');
          console.log('[FA bidder] Bid submitted successfully');
        } catch (e) {
          console.error('[FA bidder] submit error:', e);
        } finally {
          await clearPending(tabId);
          void FAExt.sendMessage({ type: 'BID_DONE', tabId });
        }
      },
    );
  } catch (e) {
    console.error('[FA bidder] Error:', e);
    try {
      await patchStatus(projectId, 'cancelled', String(e));
    } catch (_) {}
    await clearPending(tabId);
    void FAExt.sendMessage({ type: 'BID_ERROR', tabId, error: String(e) });
  }
})();
