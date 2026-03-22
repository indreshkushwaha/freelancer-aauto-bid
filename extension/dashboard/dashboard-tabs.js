/**
 * Dashboard: health checks + live tab state polling.
 */
(function () {
  // ═══════════════════════════════════════
  //  HEALTH CHECKS
  // ═══════════════════════════════════════

  const healthBar = document.getElementById('healthBar');
  const healthBackend = document.getElementById('healthBackend');
  const healthOllama = document.getElementById('healthOllama');

  async function checkHealth() {
    let backendOk = false;
    let ollamaOk = false;
    let backendHint = '';
    let ollamaHint = '';

    if (globalThis.FAExt && typeof FAExt.sendMessage === 'function') {
      try {
        const h = await FAExt.sendMessage({ type: 'GET_HEALTH' });
        backendOk = !!h?.backendOk;
        ollamaOk = !!h?.ollamaOk;
        if (!h?.backendOk && h?.backendDetail) backendHint = ' — ' + String(h.backendDetail).slice(0, 80);
        if (!h?.ollamaOk && h?.ollamaDetail) ollamaHint = ' — ' + String(h.ollamaDetail).slice(0, 80);
      } catch (e) {
        backendHint = ' (no extension bridge)';
        ollamaHint = ' (no extension bridge)';
      }
    }

    if (healthBackend) {
      healthBackend.textContent = (backendOk ? 'Backend: connected' : 'Backend: offline') + backendHint;
      healthBackend.className = 'health-item ' + (backendOk ? 'health-ok' : 'health-fail');
    }
    if (healthOllama) {
      healthOllama.textContent = (ollamaOk ? 'Ollama: connected' : 'Ollama: offline') + ollamaHint;
      healthOllama.className = 'health-item ' + (ollamaOk ? 'health-ok' : 'health-fail');
    }
    if (healthBar) {
      const allOk = backendOk && ollamaOk;
      const allFail = !backendOk && !ollamaOk;
      healthBar.className = 'health-bar ' + (allOk ? 'health-bar-ok' : allFail ? 'health-bar-fail' : 'health-bar-warn');
    }
  }

  checkHealth();
  setInterval(checkHealth, 8000);

  // ═══════════════════════════════════════
  //  TAB STATES
  // ═══════════════════════════════════════

  const tbody = document.querySelector('#tabStatesTable tbody');
  const countBadge = document.getElementById('tabCount');
  if (!tbody || !globalThis.FAExt) return;

  const STATE_LABELS = {
    loading: '\u{1F504} Loading',
    scraping: '\u{1F50D} Scraping',
    ingesting: '\u{1F4E6} Ingesting',
    scraped: '\u2705 Scraped',
    waiting_reload: '\u23F3 Waiting',
    draining: '\u{1F4E5} Draining queue',
    bidding: '\u{1F4B0} Bidding',
    bid_complete: '\u2705 Bid done',
    queue_empty: '\u23F3 Queue empty',
    error: '\u274C Error',
    idle: '\u26AA Idle',
  };

  const STATE_COLORS = {
    loading: '#e7f1ff',
    scraping: '#fff3cd',
    ingesting: '#cfe2ff',
    scraped: '#d1e7dd',
    waiting_reload: '#f8f9fa',
    draining: '#cfe2ff',
    bidding: '#fff3cd',
    bid_complete: '#d1e7dd',
    queue_empty: '#f8f9fa',
    error: '#f8d7da',
    idle: '#f8f9fa',
  };

  function formatCountdown(refreshAt) {
    if (!refreshAt || refreshAt <= 0) return '\u2014';
    const left = Math.max(0, Math.round((refreshAt - Date.now()) / 1000));
    if (left <= 0) return 'now';
    const m = Math.floor(left / 60);
    const s = left % 60;
    return m > 0 ? m + 'm ' + s + 's' : s + 's';
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  async function refreshTabStates() {
    try {
      const resp = await FAExt.sendMessage({ type: 'GET_TAB_STATES' });
      const tabs = resp?.tabs || [];
      countBadge.textContent = String(tabs.length);
      tbody.innerHTML = '';
      if (tabs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#666">No active tabs. Click Start to open search tabs.</td></tr>';
        return;
      }
      for (const t of tabs) {
        const tr = document.createElement('tr');
        tr.style.background = STATE_COLORS[t.state] || '#fff';
        tr.innerHTML = `
          <td><strong>${escapeHtml(t.skill || '?')}</strong></td>
          <td>${STATE_LABELS[t.state] || escapeHtml(t.state)}</td>
          <td style="max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(t.detail || '')}</td>
          <td>${t.projectsScraped || 0}</td>
          <td>${t.refreshCount || 0}</td>
          <td>${formatCountdown(t.refreshAt)}</td>
        `;
        tbody.appendChild(tr);
      }
    } catch (e) {
      tbody.innerHTML = '<tr><td colspan="5">Error: ' + escapeHtml(String(e)) + '</td></tr>';
    }
  }

  refreshTabStates();
  setInterval(refreshTabStates, 1500);

  // ═══════════════════════════════════════
  //  TAB DIAGNOSTICS (runs executeScript)
  // ═══════════════════════════════════════

  const diagBtn = document.getElementById('runDiag');
  const diagStatus = document.getElementById('diagStatus');
  const diagOutput = document.getElementById('diagOutput');

  if (diagBtn) {
    diagBtn.addEventListener('click', async function () {
      diagBtn.disabled = true;
      if (diagStatus) diagStatus.textContent = 'Running…';
      try {
        const resp = await FAExt.sendMessage({ type: 'DIAG_ALL_TABS' });
        if (diagOutput) {
          diagOutput.style.display = 'block';
          diagOutput.textContent = JSON.stringify(resp?.results || resp, null, 2);
        }
        if (diagStatus) diagStatus.textContent = 'Done';
      } catch (e) {
        if (diagOutput) {
          diagOutput.style.display = 'block';
          diagOutput.textContent = 'Error: ' + String(e);
        }
        if (diagStatus) diagStatus.textContent = 'Failed';
      }
      diagBtn.disabled = false;
    });
  }
})();
