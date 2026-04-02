import type { Page } from 'playwright';
import { cfg } from './config.js';
import type { RoleName } from './config.js';
import * as backend from './backend-client.js';
import * as log from './logger.js';

/** Browser-only: collect skill tags from project page (matches Freelancer DOM). */
const EXTRACT_PROJECT_SKILLS_FN = `(() => {
  var els = document.querySelectorAll('[fltrackinglabel="ProjectSkillTag"]');
  var seen = {};
  var out = [];
  for (var i = 0; i < els.length; i++) {
    var t = (els[i].textContent || '').trim().replace(/\\s+/g, ' ');
    if (t && !seen[t]) { seen[t] = true; out.push(t); }
  }
  return out;
})()`;

/**
 * Navigate to a project page, extract the description, get a draft from
 * Ollama via the backend, fill the bid form, and submit.
 *
 * Returns true if the bid was submitted successfully.
 */
export async function bidOnProject(
  page: Page,
  project: backend.QueuedProject,
  role?: RoleName,
): Promise<boolean> {
  const { id: projectId, url, title, budgetMax, skill } = project;
  const activeRole = role || cfg.role;

  log.info(`[${skill}] Opening project: ${title.slice(0, 60)}`);
  log.info(`[${skill}] Using role profile: ${activeRole}`);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });

  // Wait for the project description to render (Angular SPA)
  try {
    await page.waitForSelector(
      'app-project-details-description, [data-testid="project-description"], .project-description, main',
      { timeout: 30_000 },
    );
  } catch {
    log.warn(`[${skill}] Project description container not found`);
  }
  await page.waitForTimeout(2000);

  // Skills whitelist: every tag on the project must exist in data/skills.txt (via backend)
  const projectSkills = (await page.evaluate(EXTRACT_PROJECT_SKILLS_FN)) as string[];
  try {
    const validation = await backend.validateProjectSkills(projectSkills);
    if (!validation.ok) {
      const reason =
        'Skill whitelist: not allowed — missing or unknown: ' +
        validation.missing.join(', ');
      log.warn(`[${skill}] Skip bid: ${reason}`);
      await backend
        .patchStatus(projectId, 'cancelled', reason.slice(0, 200))
        .catch(() => {});
      return false;
    }
  } catch (e) {
    log.error(`[${skill}] Skills validation failed: ${(e as Error).message}`);
    await backend
      .patchStatus(projectId, 'cancelled', 'Skills validation request failed')
      .catch(() => {});
    return false;
  }

  // Extract description from page (string-based to avoid tsx __name issue)
  const description = await page.evaluate(`(() => {
    var root = document.querySelector('app-project-details-description') ||
               document.querySelector('[data-testid="project-description"]') ||
               document.querySelector('.project-description') ||
               document.querySelector('main');
    var t = (root && root.innerText || '').trim();
    if (t.length > 80) return t.slice(0, 8000);
    return (document.body && document.body.innerText || '').trim().slice(0, 8000);
  })()`) as string;

  // Extract budget from page (string-based to avoid tsx __name issue)
  const pageBudgetMax = await page.evaluate(`(() => {
    var sidebar = document.querySelector('app-project-view-sidebar-details') || document.body;
    var text = (sidebar && sidebar.innerText) || '';
    var dollarRange = text.match(/\\$\\s*([\\d,]+(?:\\.\\d+)?)\\s*[-–]\\s*\\$\\s*([\\d,]+(?:\\.\\d+)?)/);
    if (dollarRange) {
      return Math.max(parseFloat(dollarRange[1].replace(/,/g, '')), parseFloat(dollarRange[2].replace(/,/g, '')));
    }
    var inrRange = text.match(/₹\\s*([\\d,]+(?:\\.\\d+)?)\\s*[-–]\\s*(?:₹\\s*)?([\\d,]+(?:\\.\\d+)?)/);
    if (inrRange) {
      return Math.max(parseFloat(inrRange[1].replace(/,/g, '')), parseFloat(inrRange[2].replace(/,/g, '')));
    }
    var nums = (text.match(/[\\d,]+(?:\\.\\d+)?/g) || [])
      .map(function(n) { return parseFloat(n.replace(/,/g, '')); })
      .filter(function(x) { return !isNaN(x) && x > 0 && x < 1e9; });
    return nums.length > 0 ? Math.max.apply(null, nums) : 100;
  })()`) as number;

  const effectiveBudget = budgetMax ?? pageBudgetMax ?? 100;
  log.info(`[${skill}] Description: ${description.length} chars | Budget max: ${effectiveBudget}`);

  // Get Ollama draft from backend
  let draftResult: backend.DraftResult;
  try {
    draftResult = await backend.draft(projectId, description, effectiveBudget);
    log.ok(`[${skill}] Draft generated: ${draftResult.draftText.length} chars, bid $${draftResult.bidAmount}`);
  } catch (e) {
    log.error(`[${skill}] Draft failed: ${(e as Error).message}`);
    await backend.patchStatus(projectId, 'cancelled', 'Draft generation failed').catch(() => {});
    return false;
  }

  const { draftText, bidAmount } = draftResult;

  // Update status to pending_submit
  await backend.patchStatus(projectId, 'pending_submit', 'About to fill form').catch(() => {});

  // Wait for bid form
  try {
    await page.waitForSelector('app-bid-form, form', { timeout: 30_000 });
  } catch {
    log.warn(`[${skill}] Bid form not found, checking if already present...`);
  }
  await page.waitForTimeout(1500);

  // Fill the bid form (now includes role selection)
  const submitted = await fillAndSubmitBidForm(page, draftText, bidAmount, skill, activeRole);

  if (submitted) {
    await backend.patchStatus(projectId, 'submitted', `Bid submitted via Playwright (profile: ${activeRole})`).catch(() => {});
    log.ok(`[${skill}] Bid submitted for: ${title.slice(0, 50)} (profile: ${activeRole})`);
    return true;
  } else {
    await backend.patchStatus(projectId, 'cancelled', 'Form submission failed').catch(() => {});
    log.error(`[${skill}] Bid submission failed for: ${title.slice(0, 50)}`);
    return false;
  }
}

async function fillAndSubmitBidForm(
  page: Page,
  draftText: string,
  bidAmount: number,
  skill: string,
  role: RoleName,
): Promise<boolean> {
  try {
    // ── Step 1: Select the role profile from the "Select a profile" dropdown ──
    await selectRoleProfile(page, role, skill);

    // ── Step 2: Fill the proposal textarea ──
    const textarea = await page.$(
      '#descriptionTextArea, textarea[id*="description" i], textarea.TextArea, textarea',
    );
    if (textarea) {
      await textarea.scrollIntoViewIfNeeded();
      await textarea.click();
      await page.waitForTimeout(300);

      // Use page.evaluate for Angular-friendly value setting
      await page.evaluate(`((sel, val) => {
        var el = document.querySelector(sel);
        if (!el) return;
        var desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
        if (desc && desc.set) desc.set.call(el, val);
        else el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })(${JSON.stringify('#descriptionTextArea, textarea[id*="description" i], textarea.TextArea, textarea')}, ${JSON.stringify(draftText)})`);
      log.info(`[${skill}] Filled proposal textarea`);
    } else {
      log.warn(`[${skill}] No proposal textarea found`);
    }

    await page.waitForTimeout(500);

    // ── Step 3: Fill the bid amount input ──
    const amountInput = await page.$(
      '#bidAmountInput, input[type="number"][placeholder*="bid amount" i], fl-input.BidFormInput-inputField input.NativeElement, input[type="number"]',
    );
    if (amountInput) {
      await amountInput.scrollIntoViewIfNeeded();
      await amountInput.click();
      await page.waitForTimeout(200);

      await page.evaluate(`((sel, val) => {
        var el = document.querySelector(sel);
        if (!el) return;
        var desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        if (desc && desc.set) desc.set.call(el, val);
        else el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })(${JSON.stringify('#bidAmountInput, input[type="number"]')}, ${JSON.stringify(String(bidAmount))})`);
      log.info(`[${skill}] Set bid amount: ${bidAmount}`);
    } else {
      log.warn(`[${skill}] No bid amount input found`);
    }

    await page.waitForTimeout(500);

    // ── Step 4: Find and click the Place Bid button ──
    const placeBidBtn = await page.$(
      'fl-button[fltrackinglabel="PlaceBidButton"] button, button:has-text("Place Bid")',
    );

    if (placeBidBtn) {
      await placeBidBtn.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);

      // 10-second countdown (logged to terminal instead of overlay)
      log.info(`[${skill}] Submitting bid in 10 seconds... (Ctrl+C to abort)`);
      await page.waitForTimeout(10_000);

      await placeBidBtn.click();
      await page.waitForTimeout(2000);
      return true;
    } else {
      log.warn(`[${skill}] Place Bid button not found`);
      return false;
    }
  } catch (e) {
    log.error(`[${skill}] Form fill error: ${(e as Error).message}`);
    return false;
  }
}

/**
 * Select the role profile from the "Select a profile" dropdown in the bid form.
 *
 * The Freelancer bid form has a <select> with class "NativeElement" inside the
 * bid form section. The exact options are:
 *   - General
 *   - Aws/Devops
 *   - AI/ML
 *   - Automation Specialist
 *
 * We use selectOption({ label: role }) to match the visible text.
 * If the exact label is not found, we fallback to "General".
 */
async function selectRoleProfile(page: Page, role: RoleName, skill: string): Promise<void> {
  try {
    // Primary selector: the <select> inside the bid form with the .NativeElement class
    const selectEl = await page.$(
      'app-bid-form select.NativeElement, app-bid-form fl-select select.NativeElement, form select.NativeElement',
    );

    if (selectEl) {
      await selectEl.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);

      // Try to select by visible label text first
      try {
        await selectEl.selectOption({ label: role });
        log.ok(`[${skill}] Selected profile: "${role}"`);
        return;
      } catch {
        log.warn(`[${skill}] Could not select by label "${role}", trying by value...`);
      }

      // Fallback: try selecting by value attribute
      try {
        await selectEl.selectOption({ value: role });
        log.ok(`[${skill}] Selected profile by value: "${role}"`);
        return;
      } catch {
        log.warn(`[${skill}] Could not select by value "${role}"`);
      }

      // Last resort: fallback to "General"
      try {
        await selectEl.selectOption({ label: 'General' });
        log.warn(`[${skill}] Fell back to "General" profile`);
      } catch {
        log.warn(`[${skill}] Could not select any profile — proceeding with default`);
      }

      // Dispatch change event for Angular reactivity
      await page.evaluate(`(() => {
        var sel = document.querySelector('app-bid-form select.NativeElement, form select.NativeElement');
        if (sel) {
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          sel.dispatchEvent(new Event('input', { bubbles: true }));
        }
      })()`);
    } else {
      log.warn(`[${skill}] Profile dropdown not found — bidding with default profile`);
    }
  } catch (e) {
    log.warn(`[${skill}] Profile selection error: ${(e as Error).message} — continuing with default`);
  }

  await page.waitForTimeout(300);
}
