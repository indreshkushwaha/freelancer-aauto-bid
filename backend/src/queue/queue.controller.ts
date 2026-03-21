import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { QueueService } from './queue.service';
import { IngestDto } from './dto/ingest.dto';

@Controller('api/queue')
export class QueueController {
  constructor(private readonly queue: QueueService) {}

  @Post('ingest')
  ingest(@Body() body: IngestDto) {
    const newCount = this.queue.ingest(body.skill, body.projects);
    return { newCount };
  }

  @Get(':skill/next')
  next(@Param('skill') skill: string) {
    const decoded = decodeURIComponent(skill);
    const item = this.queue.dequeueNext(decoded);
    return item ?? { empty: true as const };
  }
}
