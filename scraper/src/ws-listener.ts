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
  description?: string;
  budget?: {
    min?: number;
    max?: number;
    currency?: string;
  };
  skills?: string[];
  link?: string;
  client?: {
    username?: string;
    id?: number;
    rating?: number;
    projects_completed?: number;
    payment_verified?: boolean;
    email_verified?: boolean;
  };
  project_details?: {
    type?: string;
    bid_count?: number;
    bid_period_days?: number;
    status?: string;
    featured?: boolean;
    urgent?: boolean;
  };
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

      const msg = parseFrame(frame.payload);
      if (!msg) return;

      // Classify and route — only act on 'project', discard everything else silently
      const kind = classifyFrame(msg);
      if (kind === 'ignored') return;
      if (kind === 'unknown') return; // optionally: log.info(`[WS] Unknown type: ${msg.channel}/${msg.body?.type}`)

      const data = msg.body.data;
      if (!data?.link) return;

      // Full project URL: freelancer.com + relative link path
      const fullUrl    = `${FL_BASE}${data.link}`;
      const skill      = pickSkill(data.skills ?? []);

      // Print a visually distinct banner — impossible to miss in the terminal
      log.newProject({
        title:           data.title ?? '(untitled)',
        url:             fullUrl,
        budgetMin:       data.budget?.min,
        budgetMax:       data.budget?.max,
        currency:        data.budget?.currency,
        skills:          data.skills ?? [],
        mappedSkill:     skill,
        bidCount:        msg.body.data.project_details?.bid_count,
        type:            msg.body.data.project_details?.type,
        clientRating:    msg.body.data.client?.rating,
        paymentVerified: msg.body.data.client?.payment_verified,
      });


      // Inject into the backend queue — the existing bidding workers will pick it up
      backend.ingest(skill, [{
        url:       fullUrl,
        title:     data.title ?? '(untitled)',
        budgetMin: data.budget?.min,
        budgetMax: data.budget?.max,
      }])
        .then(result => log.ok(`[WS] ✅ Queued (${result.newCount} new / ${result.totalSent} sent)`))
        .catch(e  => log.error(`[WS] ❌ Ingest failed: ${(e as Error).message}`));
    });

    ws.on('close', () => {
      log.warn('[WS] 🔴 Socket closed — reconnecting in 5s...');
      setTimeout(() => {
        page.goto(`${cfg.freelancerSite}/dashboard`, { waitUntil: 'domcontentloaded' })
          .catch(e => log.warn('[WS] Reconnect navigation failed: ' + (e as Error).message));
      }, 5_000);
    });

    ws.on('socketerror', err => {
      log.error('[WS] Socket error: ' + String(err));
    });
  });

  // Navigate to dashboard — this triggers Freelancer to open the notification WS connection.
  try {
    await page.goto(`${cfg.freelancerSite}/dashboard`, { waitUntil: 'domcontentloaded' });
    log.ok('[WS] Listener active — monitoring for new projects');
  } catch (e) {
    log.warn('[WS] Initial navigation failed: ' + (e as Error).message);
  }
}
