import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CsvService, CSV_BIDS, CSV_BID_LOGS, CSV_PROJECTS } from '../csv/csv.service';
import { OllamaService } from '../ollama/ollama.service';
import { EventsService } from '../events/events.service';
import { BidStage, canTransition } from './bid-stage.enum';

@Injectable()
export class BidsService {
  constructor(
    private readonly csv: CsvService,
    private readonly ollama: OllamaService,
    private readonly events: EventsService,
  ) {}

  private appendLog(bidId: string, stage: string, message?: string): void {
    const now = new Date().toISOString();
    this.csv.appendRow(CSV_BID_LOGS, {
      id: this.csv.nextBidLogNumericId(),
      bidId,
      stage,
      message: message ?? '',
      timestamp: now,
    });
    this.events.emit({ type: 'bid-log', bidId, stage, timestamp: now });
  }

  async draft(projectId: string, description: string, budgetMax: number) {
    const bidRow = this.csv
      .readAll(CSV_BIDS)
      .find((b) => b.projectId === projectId);
    if (!bidRow) {
      throw new NotFoundException(`Bid for project ${projectId} not found`);
    }
    if (bidRow.stage !== BidStage.SCRAPING) {
      throw new BadRequestException(
        `Expected stage ${BidStage.SCRAPING}, got ${bidRow.stage}`,
      );
    }
    const bidAmount = Math.round(budgetMax * 0.8 * 100) / 100;
    const prompt = `You are a freelance developer bidding on a project. Write a natural, conversational proposal under 100 words.

Avoid bullet points, markdown, or formal language. Write like you're texting a friend about work.

Project: ${description}
Budget: $${bidAmount}

Warm, confident, specific. No generic copy-paste language.`;
    const draftText = (await this.ollama.generate(prompt)).trim();
    const now = new Date().toISOString();
    this.csv.updateRow(CSV_BIDS, 'projectId', projectId, {
      stage: BidStage.DRAFT_WRITTEN,
      draftText,
      bidAmount: String(bidAmount),
      updatedAt: now,
    });
    this.appendLog(bidRow.id, BidStage.DRAFT_WRITTEN, 'Draft generated');
    this.events.emit({
      type: 'bid-update',
      projectId,
      bidId: bidRow.id,
      stage: BidStage.DRAFT_WRITTEN,
    });
    return { draftText, bidAmount, bidId: bidRow.id };
  }

  patchStatus(projectId: string, stage: string, message?: string) {
    const bidRow = this.csv
      .readAll(CSV_BIDS)
      .find((b) => b.projectId === projectId);
    if (!bidRow) {
      throw new NotFoundException(`Bid for project ${projectId} not found`);
    }
    if (!canTransition(bidRow.stage, stage)) {
      throw new BadRequestException(
        `Cannot transition ${bidRow.stage} -> ${stage}`,
      );
    }
    const now = new Date().toISOString();
    const patch: Record<string, string> = {
      stage,
      updatedAt: now,
    };
    if (stage === BidStage.SUBMITTED) {
      patch.submittedAt = now;
    }
    this.csv.updateRow(CSV_BIDS, 'projectId', projectId, patch);
    this.appendLog(bidRow.id, stage, message);
    this.events.emit({
      type: 'bid-update',
      projectId,
      bidId: bidRow.id,
      stage,
    });
    return this.getByProjectId(projectId);
  }

  list(filters: { skill?: string; stage?: string }) {
    let bids = this.csv.readAll(CSV_BIDS);
    if (filters.skill) {
      bids = bids.filter((b) => b.skill === filters.skill);
    }
    if (filters.stage) {
      bids = bids.filter((b) => b.stage === filters.stage);
    }
    const projects = this.csv.readAll(CSV_PROJECTS);
    const byPid = new Map(projects.map((p) => [p.id, p]));
    bids.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    return bids.map((b) => {
      const p = byPid.get(b.projectId);
      return {
        bidId: b.id,
        projectId: b.projectId,
        skill: b.skill,
        stage: b.stage,
        draftPreview: b.draftText.slice(0, 120),
        draftText: b.draftText,
        bidAmount: b.bidAmount ? parseFloat(b.bidAmount) : null,
        url: p?.url ?? '',
        title: p?.title ?? '',
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        submittedAt: b.submittedAt || null,
      };
    });
  }

  getByBidId(bidId: string) {
    const bidRow = this.csv.findById(CSV_BIDS, 'id', bidId);
    if (!bidRow) {
      throw new NotFoundException(`Bid ${bidId} not found`);
    }
    const project = this.csv.findById(CSV_PROJECTS, 'id', bidRow.projectId);
    const logs = this.csv
      .readAll(CSV_BID_LOGS)
      .filter((l) => l.bidId === bidId)
      .sort(
        (a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      );
    return {
      bid: {
        bidId: bidRow.id,
        projectId: bidRow.projectId,
        skill: bidRow.skill,
        stage: bidRow.stage,
        draftText: bidRow.draftText,
        bidAmount: bidRow.bidAmount ? parseFloat(bidRow.bidAmount) : null,
        createdAt: bidRow.createdAt,
        updatedAt: bidRow.updatedAt,
        submittedAt: bidRow.submittedAt || null,
      },
      project: project
        ? {
            url: project.url,
            title: project.title,
            budgetMin: project.budgetMin ? parseFloat(project.budgetMin) : null,
            budgetMax: project.budgetMax ? parseFloat(project.budgetMax) : null,
          }
        : null,
      timeline: logs.map((l) => ({
        stage: l.stage,
        message: l.message,
        timestamp: l.timestamp,
      })),
    };
  }

  getByProjectId(projectId: string) {
    const bidRow = this.csv
      .readAll(CSV_BIDS)
      .find((b) => b.projectId === projectId);
    if (!bidRow) {
      throw new NotFoundException(`Bid for project ${projectId} not found`);
    }
    return this.getByBidId(bidRow.id);
  }
}
