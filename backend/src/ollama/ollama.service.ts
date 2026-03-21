import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class OllamaService {
  private readonly logger = new Logger(OllamaService.name);
  private readonly baseUrl: string;
  private readonly primary: string;
  private readonly fallbacks: string[];

  constructor(private readonly config: ConfigService) {
    this.baseUrl =
      this.config.get<string>('OLLAMA_BASE_URL') ?? 'http://localhost:11434';
    this.primary = this.config.get<string>('OLLAMA_MODEL') ?? 'llama3';
    const fb = this.config.get<string>('OLLAMA_FALLBACK_MODELS') ?? '';
    this.fallbacks = fb
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
  }

  async generate(prompt: string): Promise<string> {
    const models = [this.primary, ...this.fallbacks];
    let lastErr: Error | null = null;
    for (const model of models) {
      try {
        const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, prompt, stream: false }),
        });
        if (res.status === 429) {
          this.logger.warn(`Ollama 429 for model ${model}, trying next`);
          continue;
        }
        if (!res.ok) {
          const t = await res.text();
          this.logger.warn(`Ollama ${res.status} for ${model}: ${t.slice(0, 200)}`);
          continue;
        }
        const data = (await res.json()) as { response?: string; message?: { content?: string } };
        const text =
          typeof data.response === 'string' && data.response.length > 0
            ? data.response
            : data.message?.content;
        if (typeof text === 'string' && text.length > 0) {
          return text;
        }
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e));
        this.logger.warn(`Ollama error for ${model}: ${lastErr.message}`);
      }
    }
    throw lastErr ?? new Error('All Ollama models exhausted');
  }
}
