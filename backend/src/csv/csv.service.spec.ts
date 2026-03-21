import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { CsvService, CSV_PROJECTS, parseCsv, escapeCsvField } from './csv.service';

describe('CsvService', () => {
  let dir: string;
  let svc: CsvService;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-csv-'));
    const moduleRef = await Test.createTestingModule({
      providers: [
        CsvService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => (key === 'DATA_DIR' ? dir : undefined),
          },
        },
      ],
    }).compile();
    svc = moduleRef.get(CsvService);
    svc.onModuleInit();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('readAll returns rows', () => {
    svc.appendRow(CSV_PROJECTS, {
      id: 'abc',
      skill: 'react',
      url: 'https://x',
      title: 'T',
      budgetMin: '1',
      budgetMax: '2',
      createdAt: 'now',
    });
    const rows = svc.readAll(CSV_PROJECTS);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('abc');
  });

  it('updateRow patches fields', () => {
    svc.appendRow(CSV_PROJECTS, {
      id: 'abc',
      skill: 'react',
      url: 'https://x',
      title: 'T',
      budgetMin: '',
      budgetMax: '',
      createdAt: 'now',
    });
    svc.updateRow(CSV_PROJECTS, 'id', 'abc', { title: 'New' });
    const rows = svc.readAll(CSV_PROJECTS);
    expect(rows[0].title).toBe('New');
  });

  it('escapes commas and quotes in fields', () => {
    const rows = parseCsv('a,"b,c","d""e"\n');
    expect(rows[0]).toEqual(['a', 'b,c', 'd"e']);
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
  });
});
