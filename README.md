# Freelancer Auto-Bidder

**NestJS backend** + either a **browser extension** (Firefox/Chrome, MV2) or the recommended **Playwright scraper** under [`scraper/`](scraper/). It opens one Freelancer search context per skill (**`.in`** or **`.com`**), enqueues projects into per-skill queues (CSVs under `data/`), drafts bids with **Ollama**, and submits bids (extension: **10-second** undo overlay; Playwright: terminal countdown). Bid amount is **80% of the scraped max budget** passed to the draft endpoint.

**Skill whitelist:** Before drafting or submitting, **every** skill tag shown on the project page (“Skills Required”) must match a line in [`data/skills.txt`](data/skills.txt). Otherwise the bid is **skipped** and marked `cancelled`. See [Skill whitelist](#skill-whitelist) below.

## Prerequisites

- Node.js 20+
- Chrome, Chromium, Firefox, or another WebExtensions browser
- [Ollama](https://ollama.com/) running locally with your chosen models pulled
- **Playwright scraper:** after `cd scraper && npm install`, run **`npx playwright install firefox`** once — downloads the Firefox build Playwright uses (separate from your system Firefox).

## Backend

```bash
cd backend
cp .env.example .env   # optional; defaults work if Ollama is on localhost:11434
npm install
npm run start:dev
```

Server listens on `http://127.0.0.1:3000` (override with `BACKEND_PORT`).

CSV files and `skills.txt` live under `DATA_DIR` (default `../data` when running from `backend/`).

| File (under `DATA_DIR`) | Purpose |
|-------------------------|---------|
| `projects.csv` | Queued project URLs and metadata |
| `bids.csv` | Bid state, draft text, amounts |
| `bid_logs.csv` | Timeline / audit log |
| `skills.txt` | **Whitelist** — one allowed skill name per line (see [Skill whitelist](#skill-whitelist)) |

### Environment

| Variable | Description |
|----------|-------------|
| `OLLAMA_BASE_URL` | Ollama HTTP API (default `http://localhost:11434`) |
| `OLLAMA_MODEL` | Primary model name |
| `OLLAMA_FALLBACK_MODELS` | Comma-separated fallbacks if primary fails or returns 429 |
| `BACKEND_PORT` | HTTP port (default `3000`) |
| `DATA_DIR` | Directory for `projects.csv`, `bids.csv`, `bid_logs.csv` |

### API (summary)

- `POST /api/queue/ingest` — `{ skill, projects: [{ url, title, budgetMin?, budgetMax? }] }` → `{ newCount }`
- `GET /api/queue/:skill/next` — next queued project or `{ empty: true }`
- `POST /api/bids/project/:projectId/draft` — `{ description, budgetMax }` → `{ draftText, bidAmount, bidId }`
- `PATCH /api/bids/project/:projectId/status` — `{ stage, message? }` (validated transitions)
- `GET /api/bids` — list (optional `?skill=&stage=`)
- `GET /api/bids/detail/:bidId` — bid + project + timeline
- `GET /api/events` — SSE stream of bid updates
- `GET /health` — liveness; includes Ollama check
- `GET /api/skills/whitelist` — JSON `{ "skills": string[] }` — lines from `skills.txt` (after trimming; header lines removed)
- `POST /api/skills/validate` — body `{ "skills": ["Python", "Linux"] }` → `{ "ok": boolean, "missing": string[], "projectSkills": string[] }`

### Bid prompt format (improved)

`POST /api/bids/project/:projectId/draft` now uses a stricter prompt template for higher-quality, project-specific proposals.

- Starts with `Hello,`
- Includes a clear understanding paragraph tailored to the project
- Adds the exact heading `Here's what I can provide:` followed by exactly 3 `•` bullet deliverables
- Adds a credibility paragraph (no fake claims)
- Adds the exact heading `Just to clarify a few things:` followed by exactly 2 `•` clarifying questions
- Includes the exact CTA line: `Please come to the chat box to discuss more about your project.`
- Ends with exact sign-off:
  - `Best regards`
  - `Sudhi Ranjan`
  - `https://sudhi.devroad.in/`

Post-processing safeguards in [`backend/src/bids/bids.service.ts`](backend/src/bids/bids.service.ts) also enforce:
- Placeholder cleanup (`[Your Name]`, `[My Name]`, `[Portfolio]`, `[Company Name]`, etc.)
- Forced greeting/sign-off format
- Portfolio URL and CTA line presence

### Skill whitelist

Projects on Freelancer list required skills as tags (`ProjectSkillTag` in the DOM). This project **only bids** when **all** of those tags are allowed:

1. Edit **`data/skills.txt`** (same folder as the CSVs — `DATA_DIR` in `.env`). Put **one skill per line**, using names as close as possible to Freelancer’s tags (e.g. `Python`, `React.js`, `Node.js`).
2. Matching is **case-insensitive**, whitespace is normalized, and **`.js`** may be omitted on either side (e.g. tag `React` can match a whitelist line `React.js`).
3. Lines that are only section headers are ignored in the whitelist: `Skills Required`, `Must-Have Skills`, `SaaS Skills Required`.
4. If **no** skill tags are found on the page, or **any** tag is not in the file, the run **does not call Ollama** and the bid row moves to **`cancelled`** with a short message.
5. **Playwright scraper** and **extension bidder** both call `POST /api/skills/validate` after opening the project page. **Restart the backend** after changing `skills.txt` so it reloads the file on startup (or restart once after edits).

To debug: `curl -s http://127.0.0.1:3000/api/skills/whitelist | head` or POST sample tags to `/api/skills/validate`.

## Reference HTML (selectors)

Saved page sources live in [`html_page/`](html_page/). `bid_submit_page.html` drives bid form selectors in [`extension/content/freelancer-dom.js`](extension/content/freelancer-dom.js). Save a search-results page as `html_page/bidlists.html` to tighten listing card selectors (see [`html_page/README.md`](html_page/README.md)).

## Playwright scraper (recommended)

A standalone process under [`scraper/`](scraper/) drives **Firefox** with **Playwright**, copies cookies from your real Firefox profile, and calls the same backend APIs as the extension. Run it from **`scraper/`**, not from `backend/` (the error `Cannot find module .../backend/src/index.ts` means you ran the command in the wrong folder).

**One-time setup**

```bash
cd scraper
npm install
npx playwright install firefox   # required once: installs Playwright’s Firefox binary (~100MB)
```

**Run** (start the backend first: `cd backend && npm run start:dev`)

```bash
cd scraper
npx tsx src/index.ts --skills "React,Python,SEO" --headed
```

Use `--headless` for no window. Skills and URLs can also be set in `scraper/.env` (`SKILLS`, `FREELANCER_SITE`, `BACKEND_URL`). Persistent login data is stored under `scraper/browser-data/`.

**Skill whitelist:** After each project page loads, the scraper reads skill tags and calls the backend. If validation fails, it skips drafting and submitting for that project (same rules as [Skill whitelist](#skill-whitelist)).

## Extension

The default **`extension/manifest.json`** is **Manifest V2** with **`background.scripts`** (no service worker), so **Firefox** and **Chrome** can both load the same folder/file.

### Chromium (Chrome, Edge, Brave, …)

1. **Extensions** → **Developer mode** → **Load unpacked** → select the **`extension/`** folder (uses `manifest.json`).

### Firefox

1. Open **`about:debugging`** → **This Firefox** → **Load Temporary Add-on…**
2. Pick **`extension/manifest.json`** (same file as Chrome — it is MV2, not MV3).

Optional: if you specifically want a **Manifest V3 service worker** on Chromium only, load **`extension/manifest.chrome-mv3.json`** via **Load unpacked** by selecting that file when Chrome asks for the manifest (or point Chrome at a copy of the folder with that file renamed to `manifest.json`).

`shared/ext-api.js` uses the **`browser`** API when present (Firefox) and falls back to **`chrome`**. If `storage.session` is missing (Firefox &lt; 138), tab/session data uses **`storage.local`** instead.

**Setup**

1. Ensure the backend is running on `http://localhost:3000` (change `API_BASE` in `background/service_worker.js`, `content/scraper.js`, `content/bidder.js`, and `popup/popup.js` if needed). Keep **`data/skills.txt`** up to date if you use the skill whitelist.
2. Log in to **Freelancer** on the **same domain** you selected (**freelancer.in** or **freelancer.com**).
3. Open the extension popup, choose **Freelancer site**, enter skills (comma or newline), **Start**.

**Popup vs control panel:** The toolbar popup **always closes** when you click outside (browser behavior). Use **`dashboard/dashboard.html`** via **Open control panel tab** — it opens a **normal tab** that stays open, shows the same controls + bid table, and keeps working while you use Freelancer tabs. After **Start**, a control panel tab opens by default (uncheck *Open panel tab after Start* to skip).

**Tabs not bidding / “Opened 0 tab(s)”:** Use the **Freelancer site** dropdown to match the TLD you browse (content scripts only run on hosts in `manifest.json`). **Start** returns a **Promise** from the background script so **Firefox** gets a real `{ count }` (async `sendResponse` often fails there). **Start** waits for storage, **SCRAPE_DONE** retries mapping lookup, and **Start** **merges** new skills into existing maps.

After code changes, **reload** the add-on.

### Behaviour

- Each skill opens the site’s **search/projects** URL for that query (see `background/service_worker.js`). After a bid, the tab returns to the **same** origin’s search URL for that skill.
- The listing scraper polls until project cards (or empty-state text) appear before ingesting; timing depends on Freelancer’s layout (server-rendered vs SPA).
- The background worker pulls `GET /api/queue/:skill/next`, navigates the tab, **waits for `tabs.onUpdated` `complete`**, then adds a short delay before the bidder runs.
- **Bidder:** After the project page loads, it collects skill tags and **`POST /api/skills/validate`**. If `ok` is false, it **cancels** the bid and signals completion so the next queue item can run — no draft and no form submit.
- **Bidder (continue if allowed):** **awaits** project description, requests draft from backend, shows the countdown overlay, then **awaits** `app-bid-form` + proposal textarea, fills, waits for **Place Bid**, then clicks (selectors may need tuning if the site markup changes).

## Tests

```bash
cd backend
npm test
npm run build
```

## Disclaimer

Automated bidding may violate Freelancer.in terms of service. Use at your own risk for testing or with explicit permission.
