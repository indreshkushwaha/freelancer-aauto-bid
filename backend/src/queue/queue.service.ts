import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as crypto from 'crypto';
import { CsvService, CSV_BIDS, CSV_BID_LOGS, CSV_PROJECTS } from '../csv/csv.service';
import { BidStage } from '../bids/bid-stage.enum';

@Injectable()
export class QueueService implements OnModuleInit {
  private readonly logger = new Logger(QueueService.name);
  /** skill -> ordered project IDs waiting to be processed */
  private readonly queues = new Map<string, string[]>();

  constructor(private readonly csv: CsvService) {}

  onModuleInit() {
    this.hydrateFromDisk();
  }

  private hydrateFromDisk(): void {
    this.queues.clear();
    const bids = this.csv.readAll(CSV_BIDS);
    const queued = bids.filter((b) => b.stage === BidStage.QUEUED);
    queued.sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
    for (const b of queued) {
      const skill = b.skill;
      if (!this.queues.has(skill)) {
        this.queues.set(skill, []);
      }
      this.queues.get(skill)!.push(b.projectId);
    }
    this.logger.log(
      `Hydrated queues: ${[...this.queues.entries()]
        .map(([k, v]) => `${k}=${v.length}`)
        .join(', ') || 'empty'}`,
    );
  }

  enqueue(skill: string, projectId: string): void {
    if (!this.queues.has(skill)) {
      this.queues.set(skill, []);
    }
    this.queues.get(skill)!.push(projectId);
  }

  queueSize(skill: string): number {
    return this.queues.get(skill)?.length ?? 0;
  }

  static projectId(skill: string, url: string): string {
    return crypto
      .createHash('sha256')
      .update(skill + url, 'utf8')
      .digest('hex')
      .slice(0, 16);
  }

  ingest(
    skill: string,
    projects: { url: string; title: string; budgetMin?: number; budgetMax?: number }[],
  ): number {
    const now = new Date().toISOString();
    let newCount = 0;
    for (const p of projects) {
      const id = QueueService.projectId(skill, p.url);
      if (this.csv.projectExists(id)) {
        continue;
      }
      this.csv.appendRow(CSV_PROJECTS, {
        id,
        skill,
        url: p.url,
        title: p.title,
        budgetMin: p.budgetMin != null ? String(p.budgetMin) : '',
        budgetMax: p.budgetMax != null ? String(p.budgetMax) : '',
        createdAt: now,
      });
      const bidId = crypto.randomUUID();
      this.csv.appendRow(CSV_BIDS, {
        id: bidId,
        projectId: id,
        skill,
        stage: BidStage.QUEUED,
        draftText: '',
        bidAmount: '',
        submittedAt: '',
        createdAt: now,
        updatedAt: now,
      });
      this.enqueue(skill, id);
      newCount++;
    }
    return newCount;
  }

  dequeueNext(skill: string): {
    id: string;
    bidId: string;
    url: string;
    title: string;
    budgetMin: number | null;
    budgetMax: number | null;
    skill: string;
  } | null {
    const q = this.queues.get(skill);
    if (!q || q.length === 0) {
      return null;
    }
    const projectId = q.shift()!;
    const bid = this.csv.readAll(CSV_BIDS).find((b) => b.projectId === projectId);
    if (!bid || bid.stage !== BidStage.QUEUED) {
      return this.dequeueNext(skill);
    }
    const project = this.csv.findById(CSV_PROJECTS, 'id', projectId);
    if (!project) {
      this.logger.warn(`Project ${projectId} missing from CSV, skipping`);
      return this.dequeueNext(skill);
    }
    const now = new Date().toISOString();
    this.csv.updateRow(CSV_BIDS, 'projectId', projectId, {
      stage: BidStage.SCRAPING,
      updatedAt: now,
    });
    this.csv.appendRow(CSV_BID_LOGS, {
      id: this.csv.nextBidLogNumericId(),
      bidId: bid.id,
      stage: BidStage.SCRAPING,
      message: 'Dequeued for tab processing',
      timestamp: now,
    });
    return {
      id: projectId,
      bidId: bid.id,
      url: project.url,
      title: project.title,
      budgetMin: project.budgetMin ? parseFloat(project.budgetMin) : null,
      budgetMax: project.budgetMax ? parseFloat(project.budgetMax) : null,
      skill,
    };
  }
}
