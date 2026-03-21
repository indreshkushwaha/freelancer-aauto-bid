import { Injectable, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { ConfigService } from '@nestjs/config';

export const CSV_PROJECTS = 'projects.csv';
export const CSV_BIDS = 'bids.csv';
export const CSV_BID_LOGS = 'bid_logs.csv';

const HEADERS: Record<string, string[]> = {
  [CSV_PROJECTS]: [
    'id',
    'skill',
    'url',
    'title',
    'budgetMin',
    'budgetMax',
    'createdAt',
  ],
  [CSV_BIDS]: [
    'id',
    'projectId',
    'skill',
    'stage',
    'draftText',
    'bidAmount',
    'submittedAt',
    'createdAt',
    'updatedAt',
  ],
  [CSV_BID_LOGS]: ['id', 'bidId', 'stage', 'message', 'timestamp'],
};

export function escapeCsvField(value: string): string {
  const s = value ?? '';
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** RFC4180-style parse: handles quoted fields and newlines inside quotes */
export function parseCsv(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (inQuotes) {
      if (c === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else {
      if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field);
        field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && content[i + 1] === '\n') {
          i++;
        }
        row.push(field);
        field = '';
        if (row.some((cell) => cell.length > 0)) {
          rows.push(row);
        }
        row = [];
      } else {
        field += c;
      }
    }
  }
  row.push(field);
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
}

@Injectable()
export class CsvService implements OnModuleInit {
  private dataDir!: string;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    const dir =
      this.config.get<string>('DATA_DIR') ??
      path.join(process.cwd(), '..', 'data');
    this.dataDir = path.isAbsolute(dir) ? dir : path.resolve(process.cwd(), dir);
    this.ensureFiles();
  }

  getDataDir(): string {
    return this.dataDir;
  }

  ensureFiles(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    for (const file of [CSV_PROJECTS, CSV_BIDS, CSV_BID_LOGS]) {
      const p = this.pathFor(file);
      if (!fs.existsSync(p)) {
        const line = HEADERS[file].join(',') + '\n';
        fs.writeFileSync(p, line, 'utf8');
      }
    }
  }

  pathFor(file: string): string {
    return path.join(this.dataDir, file);
  }

  readAll(file: string): Record<string, string>[] {
    const p = this.pathFor(file);
    if (!fs.existsSync(p)) {
      return [];
    }
    const raw = fs.readFileSync(p, 'utf8');
    if (!raw.trim()) {
      return [];
    }
    const rows = parseCsv(raw);
    if (rows.length === 0) {
      return [];
    }
    const headers = rows[0];
    const out: Record<string, string>[] = [];
    for (let r = 1; r < rows.length; r++) {
      const cells = rows[r];
      const obj: Record<string, string> = {};
      for (let c = 0; c < headers.length; c++) {
        obj[headers[c]] = cells[c] ?? '';
      }
      out.push(obj);
    }
    return out;
  }

  appendRow(file: string, row: Record<string, string>): void {
    const headers = HEADERS[file];
    const line =
      headers.map((h) => escapeCsvField(row[h] ?? '')).join(',') + '\n';
    fs.appendFileSync(this.pathFor(file), line, 'utf8');
  }

  updateRow(
    file: string,
    idField: string,
    id: string,
    patch: Record<string, string>,
  ): boolean {
    const headers = HEADERS[file];
    const rows = parseCsv(fs.readFileSync(this.pathFor(file), 'utf8'));
    if (rows.length === 0) {
      return false;
    }
    const headerRow = rows[0];
    const idIdx = headerRow.indexOf(idField);
    if (idIdx < 0) {
      return false;
    }
    let found = false;
    for (let r = 1; r < rows.length; r++) {
      if ((rows[r][idIdx] ?? '') === id) {
        found = true;
        for (const h of headers) {
          if (patch[h] !== undefined) {
            const col = headerRow.indexOf(h);
            if (col >= 0) {
              while (rows[r].length <= col) {
                rows[r].push('');
              }
              rows[r][col] = patch[h]!;
            }
          }
        }
        break;
      }
    }
    if (!found) {
      return false;
    }
    const lines = rows.map((cells) =>
      headerRow
        .map((h, i) => escapeCsvField(cells[i] ?? ''))
        .join(','),
    );
    fs.writeFileSync(this.pathFor(file), lines.join('\n') + '\n', 'utf8');
    return true;
  }

  findById(
    file: string,
    idField: string,
    id: string,
  ): Record<string, string> | null {
    const all = this.readAll(file);
    return all.find((r) => r[idField] === id) ?? null;
  }

  projectExists(projectId: string): boolean {
    return this.findById(CSV_PROJECTS, 'id', projectId) !== null;
  }

  nextBidLogNumericId(): string {
    const logs = this.readAll(CSV_BID_LOGS);
    let max = 0;
    for (const l of logs) {
      const n = parseInt(l.id, 10);
      if (!Number.isNaN(n) && n > max) {
        max = n;
      }
    }
    return String(max + 1);
  }
}
