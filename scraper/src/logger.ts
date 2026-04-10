const RESET   = '\x1b[0m';
const BOLD    = '\x1b[1m';
const DIM     = '\x1b[2m';
const RED     = '\x1b[31m';
const GREEN   = '\x1b[32m';
const YELLOW  = '\x1b[33m';
const BLUE    = '\x1b[34m';
const MAGENTA = '\x1b[35m';
const CYAN    = '\x1b[36m';
const WHITE   = '\x1b[37m';
const BG_MAGENTA = '\x1b[45m';

function ts(): string {
  return new Date().toLocaleTimeString('en-GB', { hour12: false });
}

export function info(msg: string): void {
  console.log(`${DIM}${ts()}${RESET} ${BLUE}INFO${RESET}  ${msg}`);
}

export function ok(msg: string): void {
  console.log(`${DIM}${ts()}${RESET} ${GREEN} OK ${RESET}  ${msg}`);
}

export function warn(msg: string): void {
  console.log(`${DIM}${ts()}${RESET} ${YELLOW}WARN${RESET}  ${msg}`);
}

export function error(msg: string): void {
  console.log(`${DIM}${ts()}${RESET} ${RED} ERR${RESET}  ${msg}`);
}

export function section(title: string): void {
  console.log(`\n${BOLD}${CYAN}── ${title} ──${RESET}`);
}

export interface NewProjectAlert {
  title: string;
  url: string;
  budgetMin?: number;
  budgetMax?: number;
  currency?: string;
  skills: string[];
  mappedSkill: string;
  bidCount?: number;
  type?: string;
  clientRating?: number;
  paymentVerified?: boolean;
}

/**
 * Prints a visually distinct banner when a new project arrives via WebSocket.
 * Designed to stand out from all other log output at a glance.
 */
export function newProject(alert: NewProjectAlert): void {
  const border = `${BOLD}${MAGENTA}${'━'.repeat(60)}${RESET}`;
  const badge  = `${BG_MAGENTA}${WHITE}${BOLD} ⚡ NEW PROJECT (WebSocket) ${RESET}`;
  const budgetStr = alert.budgetMax
    ? `$${alert.budgetMin ?? '?'} – $${alert.budgetMax} ${alert.currency ?? 'USD'}`
    : 'Not specified';
  const skillsStr = alert.skills.slice(0, 6).join(', ') +
    (alert.skills.length > 6 ? ` +${alert.skills.length - 6} more` : '');
  const verifiedBadge = alert.paymentVerified
    ? `${GREEN}✔ Payment Verified${RESET}`
    : `${YELLOW}⚠ Unverified Payment${RESET}`;

  console.log('');
  console.log(border);
  console.log(`  ${badge}  ${DIM}${ts()}${RESET}`);
  console.log(border);
  console.log(`  ${BOLD}${WHITE}${alert.title}${RESET}`);
  console.log(`  ${DIM}${alert.url}${RESET}`);
  console.log(`  ${GREEN}${BOLD}Budget:${RESET}  ${budgetStr}`);
  console.log(`  ${CYAN}${BOLD}Skills:${RESET}  ${skillsStr}`);
  console.log(`  ${BLUE}${BOLD}Queue→:${RESET}  "${alert.mappedSkill}"  |  Bids so far: ${alert.bidCount ?? 0}  |  ${verifiedBadge}`);
  console.log(border);
  console.log('');
}



export interface TabStatus {
  skill: string;
  state: string;
  scraped: number;
  bids: number;
  detail: string;
}

export function printTabTable(tabs: TabStatus[]): void {
  const stateColors: Record<string, string> = {
    scraping: YELLOW,
    idle: DIM,
    bidding: BLUE,
    done: GREEN,
    error: RED,
    'waiting': DIM,
    'draining': CYAN,
  };

  const header = `${BOLD}  ${'Skill'.padEnd(18)} ${'State'.padEnd(14)} ${'Scraped'.padEnd(9)} ${'Bids'.padEnd(6)} Detail${RESET}`;
  const lines = [header];

  for (const t of tabs) {
    const color = stateColors[t.state] || RESET;
    const line = `  ${t.skill.padEnd(18)} ${color}${t.state.padEnd(14)}${RESET} ${String(t.scraped).padEnd(9)} ${String(t.bids).padEnd(6)} ${DIM}${t.detail.slice(0, 50)}${RESET}`;
    lines.push(line);
  }

  console.log(lines.join('\n'));
}

export function printHealth(backend: boolean, ollama: boolean): void {
  const b = backend ? `${GREEN}connected${RESET}` : `${RED}offline${RESET}`;
  const o = ollama ? `${GREEN}connected${RESET}` : `${RED}offline${RESET}`;
  console.log(`  Backend: ${b}  |  Ollama: ${o}`);
}
