import type { BrowserContext } from 'playwright';
import { cfg } from './config.js';
import * as backend from './backend-client.js';
import * as log from './logger.js';

// Always use freelancer.com as the base for project URLs from WS notifications.
// (The link field is a relative path like /projects/...)
const FL_BASE = 'https://www.freelancer.com';

// ── Type definitions based on observed WS traffic ──────────────────────────

interface WsProjectData {
  id?: number;
  title?: string;
  appended_descr?: string;
  type?: string;
  minbudget?: number;
  maxbudget?: number;
  currencyCode?: string;
  linkUrl?: string;
  seo_url?: string;
  jobs_details?: Array<{ id: number; name: string; seo_url: string }>;
  jobString?: string;
  bid_stats?: { bid_count?: number };
  bidperiod?: number;
  userId?: number;
  userName?: string;
  client_status?: {
    email_verified?: boolean;
    phone_verified?: boolean;
    payment_verified?: boolean;
    identity_verified?: boolean;
    profile_complete?: boolean;
    deposit_made?: boolean;
    facebook_connected?: boolean;
    linkedin_connected?: boolean;
    freelancer_verified_user?: boolean;
  };
  completedProjects?: number;
  featured?: boolean;
  urgent?: boolean;
  NDA?: boolean;
}

interface WsNotificationFrame {
  channel: string;
  body: {
    type: string;
    data: WsProjectData;
  };
}

// ── Known WS message types from live Freelancer traffic ───────────────────

/**
 * All observed non-project message types on wss://notifications.freelancer.com.
 * These are silently ignored — no log spam.
 */
const IGNORED_CHANNELS = new Set([
  'onlineoffline',  // user going online/offline (getsub/unsub)
  'channels',       // channel subscription handshake
  'auth',           // authentication response
]);

/**
 * Notification types on channel:"user" that are NOT new projects.
 * From live traffic:
 *   statuschange     → a user went online/offline
 *   (add more here as new types are observed)
 */
const IGNORED_NOTIFICATION_TYPES = new Set([
  'statuschange',   // {from:2, to:1, user:id} — online/offline status
]);

// ── Frame parser ───────────────────────────────────────────────────────────

/**
 * Parses a raw SockJS frame into a typed notification object.
 *
 * SockJS control frames (silently ignored):
 *   "o" → socket opened
 *   "h" → heartbeat ping/pong
 *   "c" → socket closed
 *
 * SockJS data frame format:
 *   a["<escaped-json-string>"]  ← outer array wrapping a JSON string
 *
 * Returns null for any frame that should not be processed further.
 */
function parseFrame(raw: string): WsNotificationFrame | null {
  try {
    const text = raw.trim();

    // ── SockJS protocol control frames — always silent ──────────────────
    if (text === 'o') return null; // socket opened
    if (text === 'h') return null; // heartbeat
    if (text === 'c') return null; // socket closed (also fired as ws event)

    // ── SockJS data frame: a["<escaped-json>"] ─────────────────────────
    if (text.startsWith('a[')) {
      const outerArr = JSON.parse(text.slice(1)) as string[]; // strip leading 'a'
      if (!Array.isArray(outerArr) || outerArr.length === 0) return null;
      return JSON.parse(outerArr[0]) as WsNotificationFrame;
    }

    // ── Fallback: plain JSON (future-proofing) ──────────────────────────
    return JSON.parse(text) as WsNotificationFrame;
  } catch {
    return null; // malformed frame — discard
  }
}

/**
 * Decides whether a parsed frame is a new project notification we care about.
 *
 * Returns:
 *   'project'  → new project, should be processed and queued
 *   'ignored'  → known noise (heartbeat, auth, status, etc.) — skip silently
 *   'unknown'  → unexpected type — skip but could log for debugging
 */
function classifyFrame(msg: WsNotificationFrame): 'project' | 'ignored' | 'unknown' {
  // Channels we know produce no actionable data
  if (IGNORED_CHANNELS.has(msg.channel)) return 'ignored';

  // user channel — check the notification type
  if (msg.channel === 'user') {
    const type = msg.body?.type;
    if (IGNORED_NOTIFICATION_TYPES.has(type))  return 'ignored'; // e.g. statuschange
    if (type === 'projectSearchActive')          return 'project'; // ← the one we want
    return 'unknown'; // new type we haven't seen — skip but keep extensible
  }

  return 'unknown';
}

// ── Skill matcher ──────────────────────────────────────────────────────────

/**
 * From the incoming WS notification skills array, find the best match
 * against the configured skill list. Falls back to the first configured skill.
 */
function pickSkill(wsSkills: string[]): string {
  const configured = new Set(cfg.skills.map(s => s.toLowerCase()));
  for (const s of wsSkills) {
    if (configured.has(s.toLowerCase())) return s;
  }
  // Try partial match (e.g. "Node.js" matching "nodejs")
  for (const s of wsSkills) {
    for (const c of cfg.skills) {
      if (c.toLowerCase().includes(s.toLowerCase()) || s.toLowerCase().includes(c.toLowerCase())) {
        return c;
      }
    }
  }
  return cfg.skills[0] ?? 'General';
}

// ── Main listener ─────────────────────────────────────────────────────────

/**
 * Opens a dedicated background tab, attaches a WebSocket listener,
 * and navigates to the dashboard to trigger the Freelancer notification socket.
 *
 * - Runs as a persistent background task (fire-and-forget from index.ts).
 * - Does NOT interfere with the existing bidding tabs.
 * - On socket close, automatically re-navigates to reconnect.
 */
export async function startWsListener(ctx: BrowserContext): Promise<void> {
  log.info('[WS] Starting real-time notification listener...');

  const page = await ctx.newPage();

  // Attach the websocket handler ONCE — it persists across page navigations.
  page.on('websocket', (ws) => {
    if (!ws.url().includes('notifications.freelancer.com')) return;

    log.ok(`[WS] 🔌 Connected: ${ws.url()}`);

    ws.on('framereceived', (frame) => {
      if (typeof frame.payload !== 'string') return;
      const text = frame.payload.trim();

      // Skip SockJS control frames (open, heartbeat, close)
      if (text === 'o' || text === 'h' || text === 'c') return;

      // SockJS data frame: a["<escaped-json-string>"]
      if (!text.startsWith('a[')) return;

      let msg: { channel?: string; body?: { type?: string; data?: WsProjectData } };
      try {
        const outerArr = JSON.parse(text.slice(1)) as string[];
        msg = JSON.parse(outerArr[0]);
      } catch {
        return; // malformed — skip silently
      }

      // Only act on projectSearchActive — same filter as websocket_logger.ts
      if (msg?.body?.type !== 'projectSearchActive') return;

      const data = msg.body?.data;
      if (!data?.linkUrl) return;

      // Full project URL: freelancer.com + relative linkUrl path
      const fullUrl = `${FL_BASE}${data.linkUrl}`;
      // Skills come from jobs_details[].name in the real payload
      const skills  = (data.jobs_details ?? []).map(j => j.name);
      const skill   = pickSkill(skills);

      // Print a visually distinct banner
      log.newProject({
        title:           data.title ?? '(untitled)',
        url:             fullUrl,
        budgetMin:       data.minbudget,
        budgetMax:       data.maxbudget,
        currency:        data.currencyCode,
        skills,
        mappedSkill:     skill,
        bidCount:        data.bid_stats?.bid_count,
        type:            data.type,
        paymentVerified: data.client_status?.payment_verified,
      });

      // Inject into the backend queue — bidding workers pick it up
      backend.ingest(skill, [{
        url:       fullUrl,
        title:     data.title ?? '(untitled)',
        budgetMin: data.minbudget,
        budgetMax: data.maxbudget,
      }])
        .then(result => log.ok(`[WS] ✅ Queued (${result.newCount} new / ${result.totalSent} sent)`))
        .catch(e  => log.error(`[WS] ❌ Ingest failed: ${(e as Error).message}`));
    });

    ws.on('close', () => {
      // Silent reconnect
      setTimeout(() => {
        page.goto(`${cfg.freelancerSite}/dashboard`, { waitUntil: 'domcontentloaded' })
          .catch(() => {});
      }, 5_000);
    });

    ws.on('socketerror', err => {
      log.error('[WS] Socket error: ' + String(err));
    });
  });

  try {
    await page.goto(`${cfg.freelancerSite}/dashboard`, { waitUntil: 'domcontentloaded' });
  } catch {
    // silent
  }
}
