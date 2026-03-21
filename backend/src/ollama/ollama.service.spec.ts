import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { OllamaService } from './ollama.service';

describe('OllamaService', () => {
  const origFetch = global.fetch;

  afterEach(() => {
    global.fetch = origFetch;
  });

  it('falls back on 429', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ status: 429, ok: false })
      .mockResolvedValueOnce({
        status: 200,
        ok: true,
        json: async () => ({ response: 'ok from b' }),
      });

    const moduleRef = await Test.createTestingModule({
      providers: [
        OllamaService,
        {
          provide: ConfigService,
          useValue: {
            get: (k: string) => {
              if (k === 'OLLAMA_BASE_URL') {
                return 'http://localhost:11434';
              }
              if (k === 'OLLAMA_MODEL') {
                return 'a';
              }
              if (k === 'OLLAMA_FALLBACK_MODELS') {
                return 'b';
              }
              return undefined;
            },
          },
        },
      ],
    }).compile();
    const svc = moduleRef.get(OllamaService);
    const out = await svc.generate('p');
    expect(out).toBe('ok from b');
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});
