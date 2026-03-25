import { cfg } from './config.js';
import * as log from './logger.js';

const BASE = cfg.backendUrl.replace(/\/$/, '');

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const url = `${BASE}${path}`;
  const opts: RequestInit = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body !== undefined) {
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json() as Promise<T>;
}

export interface HealthResult {
  ok: boolean;
  ollamaOk: boolean;
  ollamaDetail: string;
}

export async function checkHealth(): Promise<HealthResult> {
  try {
    return await request<HealthResult>('GET', '/health');
  } catch (e) {
    log.error('Health check failed: ' + (e as Error).message);
    return { ok: false, ollamaOk: false, ollamaDetail: 'backend unreachable' };
  }
}

export interface IngestProject {
  url: string;
  title: string;
  budgetMin?: number;
  budgetMax?: number;
}

export interface IngestResult {
  newCount: number;
  totalSent: number;
}

export async function ingest(skill: string, projects: IngestProject[]): Promise<IngestResult> {
  return request<IngestResult>('POST', '/api/queue/ingest', { skill, projects });
}

export interface QueuedProject {
  id: string;
  bidId: string;
  url: string;
  title: string;
  budgetMin: number | null;
  budgetMax: number | null;
  skill: string;
  empty?: boolean;
}

export async function getNext(skill: string): Promise<QueuedProject | null> {
  const data = await request<QueuedProject & { empty?: boolean }>(
    'GET',
    `/api/queue/${encodeURIComponent(skill)}/next`,
  );
  if (data.empty || !data.url) return null;
  return data;
}

export interface DraftResult {
  draftText: string;
  bidAmount: number;
  bidId: string;
}

export async function draft(
  projectId: string,
  description: string,
  budgetMax: number,
): Promise<DraftResult> {
  return request<DraftResult>('POST', `/api/bids/project/${projectId}/draft`, {
    description,
    budgetMax,
  });
}

export async function patchStatus(
  projectId: string,
  stage: string,
  message?: string,
): Promise<unknown> {
  return request('PATCH', `/api/bids/project/${projectId}/status`, {
    stage,
    message,
  });
}

export interface ValidateSkillsResult {
  ok: boolean;
  missing: string[];
  projectSkills: string[];
}

export async function validateProjectSkills(
  skills: string[],
): Promise<ValidateSkillsResult> {
  return request<ValidateSkillsResult>('POST', '/api/skills/validate', { skills });
}
