const API_BASE = 'http://localhost:3000';

function getTabId() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'WHOAMI' }, (r) => {
      resolve(r?.tabId ?? null);
    });
  });
}

async function getPending(tabId) {
  const key = `pending_${tabId}`;
  const data = await chrome.storage.session.get(key);
  return data[key] || null;
}

async function clearPending(tabId) {
  const key = `pending_${tabId}`;
  await chrome.storage.session.remove(key);
}

function scrapeDescription() {
  const sels = [
    '[data-testid="project-description"]',
    '.project-description',
    '#description',
    'div[class*="Description"]',
    'main',
  ];
  for (const sel of sels) {
    const el = document.querySelector(sel);
    const t = (el?.innerText || '').trim();
    if (t.length > 80) {
      return t.slice(0, 8000);
    }
  }
  return (document.body?.innerText || '').trim().slice(0, 8000);
}

function scrapeBudgetMax() {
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

function findBidField(selectors) {
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el) {
      return el;
    }
  }
  return null;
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
  await fetch(`${API_BASE}/api/bids/project/${encodeURIComponent(projectId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage, message }),
  });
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

function trySubmitBid(draftText, bidAmount) {
  const ta =
    findBidField([
      'textarea[name="description"]',
      'textarea[formcontrolname="description"]',
      'textarea[id*="description" i]',
      'textarea[placeholder*="proposal" i]',
      'textarea',
    ]) || null;
  const amount =
    findBidField([
      'input[name="bidAmount"]',
      'input[formcontrolname="bidAmount"]',
      'input[type="number"]',
      'input[name*="amount" i]',
    ]) || null;
  if (ta) {
    ta.value = draftText;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (amount) {
    amount.value = String(bidAmount);
    amount.dispatchEvent(new Event('input', { bubbles: true }));
    amount.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const btn =
    findBidField([
      'button[type="submit"]',
      'button[class*="Bid" i]',
      'button[class*="bid" i]',
    ]) ||
    [...document.querySelectorAll('button')].find((b) => /place bid|submit bid|bid now/i.test(b.textContent || ''));
  if (btn) {
    btn.click();
  }
}

(async function main() {
  const tabId = await getTabId();
  if (tabId == null) {
    return;
  }
  const pending = await getPending(tabId);
  if (!pending?.projectId) {
    return;
  }
  const projectId = pending.projectId;

  try {
    const description = scrapeDescription();
    const budgetMax = scrapeBudgetMax();
    const { draftText, bidAmount } = await postDraft(projectId, description, budgetMax);

    await patchStatus(projectId, 'pending_submit', 'Countdown before submit');

    showOverlay(
      draftText,
      bidAmount,
      async () => {
        await patchStatus(projectId, 'cancelled', 'User cancelled in overlay');
        await clearPending(tabId);
        chrome.runtime.sendMessage({ type: 'BID_CANCELLED', tabId });
      },
      async () => {
        try {
          trySubmitBid(draftText, bidAmount);
          await patchStatus(projectId, 'submitted', 'Bid form submitted from extension');
        } catch (e) {
          console.error('[FA bidder] submit', e);
        } finally {
          await clearPending(tabId);
          chrome.runtime.sendMessage({ type: 'BID_DONE', tabId });
        }
      },
    );
  } catch (e) {
    console.error('[FA bidder]', e);
    try {
      await patchStatus(projectId, 'cancelled', String(e));
    } catch (_) {
      /* ignore */
    }
    await clearPending(tabId);
    chrome.runtime.sendMessage({ type: 'BID_ERROR', tabId, error: String(e) });
  }
})();
