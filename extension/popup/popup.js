const API_BASE = 'http://localhost:3000';

const skillsEl = document.getElementById('skills');
const startBtn = document.getElementById('start');
const startStatus = document.getElementById('startStatus');
const openDashboardBtn = document.getElementById('openDashboard');
const autoDashboardEl = document.getElementById('autoDashboard');
const tbody = document.querySelector('#bids tbody');
const modal = document.getElementById('modal');
const modalClose = document.getElementById('modalClose');
const modalTitle = document.getElementById('modalTitle');
const modalDraft = document.getElementById('modalDraft');
const modalTimeline = document.getElementById('modalTimeline');

function badgeClass(stage) {
  const s = (stage || '').replace(/[^a-z0-9_]/gi, '_');
  return `badge badge-${s}`;
}

async function refreshBids() {
  try {
    const res = await fetch(`${API_BASE}/api/bids`);
    if (!res.ok) {
      throw new Error(res.statusText);
    }
    const rows = await res.json();
    tbody.innerHTML = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${escapeHtml(r.skill)}</td>
        <td>${escapeHtml(r.title || r.projectId)}</td>
        <td><span class="${badgeClass(r.stage)}">${escapeHtml(r.stage)}</span></td>
        <td>${r.bidAmount != null ? escapeHtml(String(r.bidAmount)) : ''}</td>
        <td class="draft-cell" data-bid="${escapeHtml(r.bidId)}">${escapeHtml((r.draftPreview || '').slice(0, 80))}</td>
        <td>${escapeHtml(r.updatedAt || '')}</td>
        <td>${r.url ? `<a href="${encodeURI(r.url)}" target="_blank" rel="noreferrer">open</a>` : ''}</td>
      `;
      tbody.appendChild(tr);
    }
    tbody.querySelectorAll('.draft-cell').forEach((cell) => {
      cell.addEventListener('click', () => {
        const bidId = cell.getAttribute('data-bid');
        if (bidId) {
          openDetail(bidId, cell.closest('tr'));
        }
      });
    });
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="7">Could not load bids (${escapeHtml(String(e))}). Is the backend running?</td></tr>`;
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, '&quot;');
}

async function openDetail(bidId) {
  try {
    const res = await fetch(`${API_BASE}/api/bids/detail/${encodeURIComponent(bidId)}`);
    if (!res.ok) {
      throw new Error(res.statusText);
    }
    const data = await res.json();
    modalTitle.textContent = data.project?.title || data.bid?.projectId || 'Bid';
    modalDraft.textContent = data.bid?.draftText || '';
    modalTimeline.innerHTML = '';
    for (const ev of data.timeline || []) {
      const li = document.createElement('li');
      li.textContent = `${ev.timestamp} — ${ev.stage}${ev.message ? `: ${ev.message}` : ''}`;
      modalTimeline.appendChild(li);
    }
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
  } catch (e) {
    alert(String(e));
  }
}

function closeModal() {
  modal.classList.add('hidden');
  modal.setAttribute('aria-hidden', 'true');
}

modalClose.addEventListener('click', closeModal);
modal.querySelector('.modal-backdrop').addEventListener('click', closeModal);

async function openControlPanelTab() {
  if (!globalThis.FAExt) {
    return;
  }
  await FAExt.sendMessage({ type: 'OPEN_DASHBOARD' });
}

if (openDashboardBtn) {
  openDashboardBtn.addEventListener('click', async () => {
    try {
      await openControlPanelTab();
      startStatus.textContent = 'Control panel tab opened.';
    } catch (e) {
      startStatus.textContent = String(e?.message || e);
    }
  });
}

startBtn.addEventListener('click', async () => {
  startStatus.textContent = '';
  if (!globalThis.FAExt) {
    startStatus.textContent = 'FAExt not loaded';
    return;
  }
  try {
    const resp = await FAExt.sendMessage({
      type: 'START',
      skillsText: skillsEl.value,
    });
    if (resp && resp.ok === false) {
      startStatus.textContent = resp.error || 'Start failed';
      return;
    }
    startStatus.textContent = `Opened ${resp?.count ?? 0} tab(s). Maps saved — scrapers can route.`;
    const auto = !autoDashboardEl || autoDashboardEl.checked;
    if (auto) {
      await openControlPanelTab();
    }
  } catch (e) {
    startStatus.textContent = String(e?.message || e);
  }
});

setInterval(refreshBids, 3000);
refreshBids();
