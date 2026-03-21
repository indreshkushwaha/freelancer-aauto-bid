export enum BidStage {
  QUEUED = 'queued',
  SCRAPING = 'scraping',
  DRAFT_WRITTEN = 'draft_written',
  PENDING_SUBMIT = 'pending_submit',
  SUBMITTED = 'submitted',
  CANCELLED = 'cancelled',
}

const allowed: Record<string, Set<string>> = {
  [BidStage.QUEUED]: new Set([BidStage.SCRAPING, BidStage.CANCELLED]),
  [BidStage.SCRAPING]: new Set([
    BidStage.DRAFT_WRITTEN,
    BidStage.CANCELLED,
  ]),
  [BidStage.DRAFT_WRITTEN]: new Set([
    BidStage.PENDING_SUBMIT,
    BidStage.SUBMITTED,
    BidStage.CANCELLED,
  ]),
  [BidStage.PENDING_SUBMIT]: new Set([
    BidStage.SUBMITTED,
    BidStage.CANCELLED,
  ]),
  [BidStage.SUBMITTED]: new Set(),
  [BidStage.CANCELLED]: new Set(),
};

export function canTransition(from: string, to: string): boolean {
  const set = allowed[from];
  if (!set) {
    return false;
  }
  return set.has(to);
}
