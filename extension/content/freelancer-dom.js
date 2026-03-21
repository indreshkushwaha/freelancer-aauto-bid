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

  window.FreelancerDOM = FA;
})();
