/**
 * DOM selection helpers for Freelancer.in/.com
 *
 * SEARCH RESULTS page (/job-search/projects/): server-rendered, NOT Angular.
 *   .JobSearchCard-list > .JobSearchCard-item > .JobSearchCard-item-inner
 *     .JobSearchCard-primary > .JobSearchCard-primary-heading
 *       > a.JobSearchCard-primary-heading-link[href="/projects/..."]
 *     .JobSearchCard-secondary > .JobSearchCard-secondary-price (₹49168)
 *
 * PROJECT page (/projects/...): Angular SPA.
 *   app-bid-form, #descriptionTextArea, #bidAmountInput, PlaceBidButton
 *
 * Exposed on window.FreelancerDOM.
 */
(function () {
  const FA = {};

  // ═══════════════════════════════════════════════
  //  BID FORM HELPERS (project page — Angular SPA)
  // ═══════════════════════════════════════════════

  FA.getBidFormRoot = function () {
    return document.querySelector('app-bid-form') || document.body;
  };

  FA.findProposalTextarea = function (root) {
    const r = root || FA.getBidFormRoot();
    return (
      r.querySelector('#descriptionTextArea') ||
      r.querySelector('textarea[id*="description" i]') ||
      r.querySelector('textarea.TextArea') ||
      r.querySelector('textarea')
    );
  };

  FA.findBidAmountInput = function (root) {
    const r = root || FA.getBidFormRoot();
    return (
      r.querySelector('#bidAmountInput') ||
      r.querySelector('input[type="number"][placeholder*="bid amount" i]') ||
      r.querySelector('fl-input.BidFormInput-inputField input.NativeElement') ||
      r.querySelector('input[type="number"]')
    );
  };

  FA.findPlaceBidButton = function (root) {
    const r = root || FA.getBidFormRoot();
    const byTrack = r.querySelector(
      'fl-button[fltrackinglabel="PlaceBidButton"] button.ButtonElement, fl-button[fltrackinglabel="PlaceBidButton"] button',
    );
    if (byTrack) return byTrack;
    for (const b of r.querySelectorAll('button.ButtonElement, button[type="button"], button')) {
      if (/^place bid$/i.test((b.textContent || '').trim())) return b;
    }
    for (const b of r.querySelectorAll('button')) {
      const t = (b.textContent || '').trim();
      if (/place bid/i.test(t) && !/place bid on another/i.test(t)) return b;
    }
    return null;
  };

  FA.setNativeValue = function (el, value) {
    if (!el) return;
    const str = String(value);
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, str);
    else el.value = str;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    try { el.dispatchEvent(new InputEvent('input', { bubbles: true, data: str, inputType: 'insertText' })); } catch (_) {}
  };

  FA.findProjectDescriptionRoot = function () {
    return (
      document.querySelector('app-project-details-description') ||
      document.querySelector('[data-testid="project-description"]') ||
      document.querySelector('.project-description') ||
      document.querySelector('main')
    );
  };

  FA.scrapeBudgetMaxFromProjectPage = function () {
    const sidebar = document.querySelector('app-project-view-sidebar-details') || document.body;
    const text = sidebar.innerText || '';
    const dollarRange = text.match(/\$\s*([\d,]+(?:\.\d+)?)\s*[-–]\s*\$\s*([\d,]+(?:\.\d+)?)/);
    if (dollarRange) {
      return Math.max(parseFloat(dollarRange[1].replace(/,/g, '')), parseFloat(dollarRange[2].replace(/,/g, '')));
    }
    const inrRange = text.match(/₹\s*([\d,]+(?:\.\d+)?)\s*[-–]\s*(?:₹\s*)?([\d,]+(?:\.\d+)?)/);
    if (inrRange) {
      return Math.max(parseFloat(inrRange[1].replace(/,/g, '')), parseFloat(inrRange[2].replace(/,/g, '')));
    }
    const nums = (text.match(/[\d,]+(?:\.\d+)?/g) || [])
      .map(n => parseFloat(n.replace(/,/g, '')))
      .filter(x => !Number.isNaN(x) && x > 0 && x < 1e9);
    return nums.length > 0 ? Math.max(...nums) : 100;
  };

  // ═══════════════════════════════════════════════
  //  SEARCH PAGE HELPERS (/job-search/projects/)
  // ═══════════════════════════════════════════════

  FA.isProjectJobUrl = function (href) {
    if (!href || href.startsWith('javascript:')) return false;
    try {
      const u = new URL(href, location.origin);
      if (!/^(www\.)?freelancer\.(com|in)$/i.test(u.hostname)) return false;
      const p = u.pathname;
      return (/^\/projects\/.+/i.test(p) && !/\/projects\/search/i.test(p)) ||
             (/^\/project\/.+/i.test(p) && !/\/project\/search/i.test(p));
    } catch (_) {
      return false;
    }
  };

  /**
   * Collect project cards from the search page.
   * The REAL structure (from live freelancer.in/job-search/projects):
   *   .JobSearchCard-item > .JobSearchCard-item-inner
   *     > .JobSearchCard-primary > .JobSearchCard-primary-heading
   *       > a.JobSearchCard-primary-heading-link[href="/projects/..."]
   */
  FA.collectSearchProjectCards = function () {
    const cards = [];
    const seenUrls = new Set();

    function addCard(linkEl, cardRoot) {
      const href = linkEl.getAttribute('href') || linkEl.href;
      if (!FA.isProjectJobUrl(href)) return;
      const fullUrl = new URL(href, location.origin).href.split('?')[0];
      if (seenUrls.has(fullUrl)) return;
      seenUrls.add(fullUrl);
      cards.push({ root: cardRoot || linkEl, link: linkEl, url: fullUrl });
    }

    /** Strategy 1: .JobSearchCard-item (server-rendered /job-search/ page) */
    document.querySelectorAll('.JobSearchCard-item').forEach(function (item) {
      const link = item.querySelector('a.JobSearchCard-primary-heading-link[href]') ||
                   item.querySelector('a[data-heading-link][href]') ||
                   item.querySelector('a[href*="/projects/"]');
      if (link) addCard(link, item);
    });
    if (cards.length > 0) {
      console.log('[FA DOM] Strategy 1 (.JobSearchCard-item):', cards.length);
      return cards;
    }

    /** Strategy 2: a[fltrackinglabel="RedirectToPVP"] (Angular SPA search) */
    document.querySelectorAll('a[fltrackinglabel="RedirectToPVP"]').forEach(function (a) {
      addCard(a, a.querySelector('fl-project-contest-card') || a);
    });
    if (cards.length > 0) {
      console.log('[FA DOM] Strategy 2 (RedirectToPVP):', cards.length);
      return cards;
    }

    /** Strategy 3: fl-project-contest-card.ProjectCard (Angular SPA) */
    document.querySelectorAll('fl-project-contest-card').forEach(function (card) {
      const a = card.closest('a[href]');
      if (a) addCard(a, card);
    });
    if (cards.length > 0) {
      console.log('[FA DOM] Strategy 3 (fl-project-contest-card):', cards.length);
      return cards;
    }

    /** Strategy 4: [data-project-card] attribute */
    document.querySelectorAll('[data-project-card]').forEach(function (el) {
      const link = el.querySelector('a[href*="/projects/"]') || el.querySelector('a[href*="/project/"]');
      if (link) addCard(link, el);
    });
    if (cards.length > 0) {
      console.log('[FA DOM] Strategy 4 ([data-project-card]):', cards.length);
      return cards;
    }

    /** Strategy 5: brute force — any <a> whose href matches a project URL */
    document.querySelectorAll('a[href*="/projects/"], a[href*="/project/"]').forEach(function (a) {
      addCard(a, a.closest('.JobSearchCard-item, fl-project-contest-card, article, li, div') || a.parentElement);
    });
    console.log('[FA DOM] Strategy 5 (brute force):', cards.length);
    return cards;
  };

  /** Extract title from a card */
  FA.extractCardTitle = function (root, linkEl) {
    const titleEl = root.querySelector('a.JobSearchCard-primary-heading-link') ||
                    root.querySelector('h2.Title-text') ||
                    root.querySelector('h2, h3');
    if (titleEl) {
      const t = titleEl.textContent.trim();
      if (t.length >= 3 && t.length < 300) return t;
    }
    const text = (linkEl.textContent || '').trim();
    return text.length > 200 ? text.slice(0, 200) : (text || '(untitled)');
  };

  /** Parse budget from card text. Handles ₹49168 (single avg) and ₹1,500 – 12,500 (range) */
  FA.parseBudgetFromCardText = function (text) {
    if (!text) return { budgetMin: undefined, budgetMax: undefined };
    const compact = text.replace(/\s+/g, ' ');
    const range = compact.match(/(?:₹|Rs\.?|USD|\$)\s*([\d,.]+)\s*[-–]\s*(?:₹|Rs\.?|USD|\$)?\s*([\d,.]+)/i);
    if (range) {
      const a = parseFloat(range[1].replace(/,/g, ''));
      const b = parseFloat(range[2].replace(/,/g, ''));
      if (!Number.isNaN(a) && !Number.isNaN(b)) return { budgetMin: Math.min(a, b), budgetMax: Math.max(a, b) };
    }
    const priceEl = (typeof document !== 'undefined') ? null : null;
    const single = compact.match(/(?:₹|Rs\.?|USD|\$)\s*([\d,.]+)/);
    if (single) {
      const v = parseFloat(single[1].replace(/,/g, ''));
      if (!Number.isNaN(v)) return { budgetMin: v, budgetMax: v };
    }
    return { budgetMin: undefined, budgetMax: undefined };
  };

  // ═══════════════════════════════════════
  //  ASYNC WAIT HELPERS
  // ═══════════════════════════════════════

  FA.wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /** Wait for DOM parsed (DOMContentLoaded). Does NOT wait for `load` — that
   *  blocks for 30+ seconds on heavy pages while Angular has already rendered. */
  FA.whenDocumentReady = async function () {
    if (document.readyState === 'loading') {
      await new Promise(function (r) { document.addEventListener('DOMContentLoaded', r, { once: true }); });
    }
  };

  FA.waitForCondition = async function (predicate, opts) {
    const timeoutMs = (opts && opts.timeoutMs != null) ? opts.timeoutMs : 60000;
    const intervalMs = (opts && opts.intervalMs != null) ? opts.intervalMs : 250;
    const start = Date.now();
    let lastErr;
    while (Date.now() - start < timeoutMs) {
      try {
        const result = await Promise.resolve(predicate());
        if (result) return result;
      } catch (e) { lastErr = e; }
      await FA.wait(intervalMs);
    }
    const msg = (opts && opts.timeoutMessage) || 'waitForCondition timeout';
    throw new Error(lastErr ? msg + ': ' + lastErr.message : msg);
  };

  FA.waitForSelector = async function (sel, root, opts) {
    return FA.waitForCondition(() => (root || document).querySelector(sel), opts || {});
  };

  FA.isElementVisible = function (el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    const s = window.getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0' && r.width > 0 && r.height > 0;
  };

  /**
   * Wait for search listings. The /job-search/ page is server-rendered so cards
   * should be present almost immediately after DOMContentLoaded.
   */
  FA.waitForSearchListingsReady = async function (timeoutMs) {
    const limit = timeoutMs != null ? timeoutMs : 30000;
    await FA.whenDocumentReady();
    console.log('[FA DOM] Document ready, checking for project cards...');
    await FA.wait(500);
    const deadline = Date.now() + limit;
    let polls = 0;
    while (Date.now() < deadline) {
      polls++;
      const cards = FA.collectSearchProjectCards();
      if (cards.length > 0) {
        console.log('[FA DOM] Found', cards.length, 'cards after', polls, 'polls');
        return 'has-cards';
      }
      const text = document.body ? document.body.innerText.slice(0, 5000) : '';
      if (/no projects matching|no results found|0\s+projects found/i.test(text)) {
        console.log('[FA DOM] Empty state detected');
        return 'empty-state';
      }
      if (polls % 10 === 0) {
        console.log('[FA DOM] Poll #' + polls + ', no cards yet. Links on page:', document.querySelectorAll('a[href*="/projects/"]').length);
      }
      await FA.wait(500);
    }
    console.warn('[FA DOM] Timed out waiting for cards');
    return 'timeout';
  };

  FA.waitForProjectDetailsReady = async function (timeoutMs) {
    const limit = timeoutMs != null ? timeoutMs : 90000;
    await FA.whenDocumentReady();
    try {
      await FA.waitForSelector('app-root', document, { timeoutMs: 25000, intervalMs: 200 });
    } catch (_) {}
    await FA.wait(500);
    await FA.waitForCondition(
      () => {
        const root = FA.findProjectDescriptionRoot();
        return root && root.innerText.trim().length >= 120;
      },
      { timeoutMs: limit, intervalMs: 350, timeoutMessage: 'Project description not loaded' },
    );
    await FA.wait(400);
  };

  FA.waitForBidFormReady = async function (timeoutMs) {
    const limit = timeoutMs != null ? timeoutMs : 90000;
    await FA.whenDocumentReady();
    try { await FA.waitForSelector('app-root', document, { timeoutMs: 20000, intervalMs: 200 }); } catch (_) {}
    await FA.wait(400);
    await FA.waitForCondition(
      () => {
        const form = document.querySelector('app-bid-form');
        if (!form) return false;
        const ta = FA.findProposalTextarea(form);
        return ta && ta.isConnected && FA.isElementVisible(ta);
      },
      { timeoutMs: limit, intervalMs: 350, timeoutMessage: 'Bid form not ready' },
    );
    await FA.wait(450);
  };

  FA.waitForPlaceBidButtonReady = async function (timeoutMs) {
    const limit = timeoutMs != null ? timeoutMs : 25000;
    const form = FA.getBidFormRoot();
    const btn = await FA.waitForCondition(
      () => { const b = FA.findPlaceBidButton(form); return b && b.isConnected ? b : false; },
      { timeoutMs: limit, intervalMs: 200, timeoutMessage: 'Place Bid button not found' },
    );
    if (btn && typeof btn.scrollIntoView === 'function') {
      btn.scrollIntoView({ block: 'center', behavior: 'instant' });
      await FA.wait(350);
    }
    return btn;
  };

  window.FreelancerDOM = FA;
})();
