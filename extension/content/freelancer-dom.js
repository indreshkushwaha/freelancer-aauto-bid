/**
 * DOM selection helpers aligned with saved reference HTML in html_page/
 * - bid_submit_page.html: app-bid-form, #descriptionTextArea, #bidAmountInput, fltrackinglabel PlaceBidButton
 * - bidlists.html: (paste search results HTML here to tighten selectors)
 *
 * Exposed on window.FreelancerDOM for content scripts loaded after this file.
 */
(function () {
  const FA = {};

  /** Bid form host (Angular); keeps us off search bars and other inputs */
  FA.getBidFormRoot = function () {
    return document.querySelector('app-bid-form') || document.body;
  };

  /** Proposal / description textarea (label for="descriptionTextArea") */
  FA.findProposalTextarea = function (root) {
    const r = root || FA.getBidFormRoot();
    const byId = r.querySelector('#descriptionTextArea');
    if (byId && byId.tagName === 'TEXTAREA') {
      return byId;
    }
    const labeled = r.querySelector('textarea[id*="description" i]');
    if (labeled) {
      return labeled;
    }
    const inForm = r.querySelector('textarea.TextArea');
    if (inForm) {
      return inForm;
    }
    return r.querySelector('textarea');
  };

  /** Bid amount (id="bidAmountInput", type="number", fl-input BidFormInput) */
  FA.findBidAmountInput = function (root) {
    const r = root || FA.getBidFormRoot();
    const byId = r.querySelector('#bidAmountInput');
    if (byId && byId.tagName === 'INPUT') {
      return byId;
    }
    const num = r.querySelector('input[type="number"][placeholder*="bid amount" i]');
    if (num) {
      return num;
    }
    const fl = r.querySelector('fl-input.BidFormInput-inputField input.NativeElement');
    if (fl) {
      return fl;
    }
    return r.querySelector('input[type="number"]');
  };

  /** Primary CTA: fl-button[fltrackinglabel="PlaceBidButton"] > button.ButtonElement */
  FA.findPlaceBidButton = function (root) {
    const r = root || FA.getBidFormRoot();
    const byTrack = r.querySelector(
      'fl-button[fltrackinglabel="PlaceBidButton"] button.ButtonElement, fl-button[fltrackinglabel="PlaceBidButton"] button',
    );
    if (byTrack) {
      return byTrack;
    }
    const buttons = r.querySelectorAll('button.ButtonElement, button[type="button"]');
    for (const b of buttons) {
      const t = (b.textContent || '').trim();
      if (/^place bid$/i.test(t)) {
        return b;
      }
    }
    for (const b of r.querySelectorAll('button')) {
      const t = (b.textContent || '').trim();
      if (/place bid/i.test(t) && !/place bid on another/i.test(t)) {
        return b;
      }
    }
    return null;
  };

  /**
   * Set value in a way Angular / fl-input often picks up.
   */
  FA.setNativeValue = function (el, value) {
    if (!el) {
      return;
    }
    const str = String(value);
    const tag = el.tagName;
    const proto =
      tag === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) {
      desc.set.call(el, str);
    } else {
      el.value = str;
    }
    el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    try {
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: str, inputType: 'insertText' }));
    } catch (_) {
      /* InputEvent not always needed */
    }
  };

  /** Project description on project view (not bid form) */
  FA.findProjectDescriptionRoot = function () {
    const host = document.querySelector('app-project-details-description');
    if (host) {
      return host;
    }
    return (
      document.querySelector('[data-testid="project-description"]') ||
      document.querySelector('.project-description') ||
      document.querySelector('main')
    );
  };

  /** Budget range text often near "Project Type" / "USD" on sidebar — fallback: body */
  FA.scrapeBudgetMaxFromProjectPage = function () {
    const sidebar = document.querySelector('app-project-view-sidebar-details') || document.body;
    const text = sidebar.innerText || '';
    const range = text.match(/\$\s*([\d,]+(?:\.\d+)?)\s*-\s*\$\s*([\d,]+(?:\.\d+)?)/);
    if (range) {
      return Math.max(
        parseFloat(range[1].replace(/,/g, '')),
        parseFloat(range[2].replace(/,/g, '')),
      );
    }
    const nums = text.match(/[\d,]+(?:\.\d+)?/g);
    if (!nums || nums.length === 0) {
      return 100;
    }
    const parsed = nums
      .map((n) => parseFloat(n.replace(/,/g, '')))
      .filter((x) => !Number.isNaN(x) && x > 0 && x < 1e9);
    if (parsed.length === 0) {
      return 100;
    }
    return Math.max(...parsed);
  };

  /** /projects/... job URLs only (excludes search, manage, etc.) */
  FA.isProjectJobUrl = function (href) {
    if (!href || href.startsWith('javascript:')) {
      return false;
    }
    try {
      const u = new URL(href, location.origin);
      if (!/^(www\.)?freelancer\.(com|in)$/i.test(u.hostname)) {
        return false;
      }
      const p = u.pathname;
      return /^\/projects\/.+/i.test(p) && !/\/projects\/search/i.test(p);
    } catch (_) {
      return false;
    }
  };

  /**
   * Collect cards from search results page (reference: html_page/bidlists.html when saved).
   * Order: stable Freelancer.in patterns, then generic project links.
   */
  FA.collectSearchProjectCards = function () {
    const cardSelectors = [
      '[data-testid="job-card"]',
      '[data-testid="JobCard"]',
      '.JobSearchCard',
      'article[class*="JobSearch"]',
      'fl-card[class*="Job"]',
      'fl-card',
    ];
    const seenRoots = new Set();
    const cards = [];
    for (const sel of cardSelectors) {
      document.querySelectorAll(sel).forEach((root) => {
        if (seenRoots.has(root)) {
          return;
        }
        const link = [...root.querySelectorAll('a[href]')].find((a) =>
          FA.isProjectJobUrl(a.getAttribute('href')),
        );
        if (!link) {
          return;
        }
        seenRoots.add(root);
        cards.push({ root, link });
      });
    }
    if (cards.length > 0) {
      return cards;
    }
    /** Fallback: any project links (dedupe by URL) */
    const links = [...document.querySelectorAll('a[href*="/projects/"]')].filter((a) =>
      FA.isProjectJobUrl(a.getAttribute('href')),
    );
    const byUrl = new Map();
    for (const link of links) {
      const url = link.href.split('?')[0];
      if (!byUrl.has(url)) {
        byUrl.set(url, { root: link.closest('article, fl-card, li, div') || link.parentElement, link });
      }
    }
    return [...byUrl.values()];
  };

  FA.parseBudgetFromCardText = function (text) {
    if (!text) {
      return { budgetMin: undefined, budgetMax: undefined };
    }
    const compact = text.replace(/\s+/g, ' ');
    const range = compact.match(
      /(?:₹|Rs\.?|USD|\$)\s*([\d,.]+)\s*[-–]\s*(?:₹|Rs\.?|USD|\$)?\s*([\d,.]+)/i,
    );
    if (range) {
      const a = parseFloat(range[1].replace(/,/g, ''));
      const b = parseFloat(range[2].replace(/,/g, ''));
      if (!Number.isNaN(a) && !Number.isNaN(b)) {
        return { budgetMin: Math.min(a, b), budgetMax: Math.max(a, b) };
      }
    }
    const nums = compact.match(/[\d,.]+/g);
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
  };

  // --- Async: wait for load / SPA hydration (avoid racing Angular) ---

  FA.wait = function (ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  };

  /** Resolve after DOMContentLoaded + window load (if still in progress). */
  FA.whenDocumentReady = async function () {
    if (document.readyState === 'loading') {
      await new Promise(function (resolve) {
        document.addEventListener('DOMContentLoaded', resolve, { once: true });
      });
    }
    if (document.readyState !== 'complete') {
      await new Promise(function (resolve) {
        window.addEventListener('load', resolve, { once: true });
      });
    }
  };

  /**
   * Poll until predicate returns a truthy value, then return that value.
   * @throws if timeoutMs elapses
   */
  FA.waitForCondition = async function (predicate, opts) {
    const timeoutMs = opts && opts.timeoutMs != null ? opts.timeoutMs : 60000;
    const intervalMs = opts && opts.intervalMs != null ? opts.intervalMs : 250;
    const start = Date.now();
    let lastErr;
    while (Date.now() - start < timeoutMs) {
      try {
        const result = await Promise.resolve(predicate());
        if (result) {
          return result;
        }
      } catch (e) {
        lastErr = e;
      }
      await FA.wait(intervalMs);
    }
    const msg = (opts && opts.timeoutMessage) || 'waitForCondition timeout';
    throw new Error(lastErr ? msg + ': ' + lastErr.message : msg);
  };

  FA.waitForSelector = async function (selector, root, opts) {
    const r = root || document;
    return FA.waitForCondition(() => r.querySelector(selector), opts || {});
  };

  FA.isElementVisible = function (el) {
    if (!el || !el.isConnected) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    return rect.width > 0 && rect.height > 0;
  };

  /**
   * Search results: app shell + cards or empty-state copy, or timeout.
   * @returns {'has-cards'|'empty-state'|'timeout'}
   */
  FA.waitForSearchListingsReady = async function (timeoutMs) {
    const limit = timeoutMs != null ? timeoutMs : 90000;
    await FA.whenDocumentReady();
    try {
      await FA.waitForSelector('app-root', document, {
        timeoutMs: 25000,
        intervalMs: 200,
        timeoutMessage: 'app-root not found (search page)',
      });
    } catch (_) {
      /* continue; page may still render */
    }
    await FA.wait(500);
    const deadline = Date.now() + limit;
    while (Date.now() < deadline) {
      const cards = FA.collectSearchProjectCards();
      if (cards.length > 0) {
        await FA.wait(400);
        return 'has-cards';
      }
      const snippet = document.body ? document.body.innerText.slice(0, 8000) : '';
      if (/no projects matching|no results found|0\s+projects|no matching projects|did not find any projects/i.test(snippet)) {
        return 'empty-state';
      }
      await FA.wait(400);
    }
    return 'timeout';
  };

  /** Project view: enough description text for drafting. */
  FA.waitForProjectDetailsReady = async function (timeoutMs) {
    const limit = timeoutMs != null ? timeoutMs : 90000;
    await FA.whenDocumentReady();
    try {
      await FA.waitForSelector('app-root', document, {
        timeoutMs: 25000,
        intervalMs: 200,
        timeoutMessage: 'app-root not found (project page)',
      });
    } catch (_) {}
    await FA.wait(500);
    await FA.waitForCondition(
      () => {
        const root = FA.findProjectDescriptionRoot();
        const t = root ? root.innerText.trim() : '';
        return t.length >= 120;
      },
      {
        timeoutMs: limit,
        intervalMs: 350,
        timeoutMessage: 'Project description did not load in time',
      },
    );
    await FA.wait(400);
  };

  /** Bid block: form mounted + proposal textarea visible. */
  FA.waitForBidFormReady = async function (timeoutMs) {
    const limit = timeoutMs != null ? timeoutMs : 90000;
    await FA.whenDocumentReady();
    try {
      await FA.waitForSelector('app-root', document, { timeoutMs: 20000, intervalMs: 200 });
    } catch (_) {}
    await FA.wait(400);
    await FA.waitForCondition(
      () => {
        const form = document.querySelector('app-bid-form');
        if (!form) {
          return false;
        }
        const ta = FA.findProposalTextarea(form);
        return !!(ta && ta.isConnected && FA.isElementVisible(ta));
      },
      {
        timeoutMs: limit,
        intervalMs: 350,
        timeoutMessage: 'Bid form (proposal textarea) not ready',
      },
    );
    await FA.wait(450);
  };

  /** Place Bid control in DOM; scroll into view before click. */
  FA.waitForPlaceBidButtonReady = async function (timeoutMs) {
    const limit = timeoutMs != null ? timeoutMs : 25000;
    const form = FA.getBidFormRoot();
    const btn = await FA.waitForCondition(
      () => {
        const b = FA.findPlaceBidButton(form);
        return b && b.isConnected ? b : false;
      },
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
