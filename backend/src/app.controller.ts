import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Controller()
export class AppController {
  private readonly ollamaBase: string;

  constructor(private readonly config: ConfigService) {
    this.ollamaBase =
      this.config.get<string>('OLLAMA_BASE_URL') ?? 'http://localhost:11434';
  }

  @Get('health')
  async health() {
    let ollamaOk = false;
    let ollamaDetail = '';
    try {
      const url = `${this.ollamaBase.replace(/\/$/, '')}/api/tags`;
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      ollamaOk = res.ok;
      ollamaDetail = ollamaOk ? 'connected' : `HTTP ${res.status}`;
    } catch (e) {
      ollamaDetail = String((e as Error)?.message || e).slice(0, 120);
    }
    return { ok: true, ollamaOk, ollamaDetail, ollamaUrl: this.ollamaBase };
  }
}
