import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CsvModule } from './csv/csv.module';
import { EventsModule } from './events/events.module';
import { OllamaModule } from './ollama/ollama.module';
import { QueueModule } from './queue/queue.module';
import { BidsModule } from './bids/bids.module';
import { AppController } from './app.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../.env'],
    }),
    CsvModule,
    EventsModule,
    OllamaModule,
    QueueModule,
    BidsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
