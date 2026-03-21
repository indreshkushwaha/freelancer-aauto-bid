import { Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);
  private readonly clients = new Set<Response>();

  register(res: Response): void {
    this.clients.add(res);
    res.on('close', () => {
      this.clients.delete(res);
    });
  }

  emit(payload: unknown): void {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.clients) {
      try {
        client.write(line);
      } catch (e) {
        this.logger.warn(`SSE write failed: ${e}`);
        this.clients.delete(client);
      }
    }
  }
}
