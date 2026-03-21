import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { BidsService } from './bids.service';
import { DraftDto } from './dto/draft.dto';
import { PatchStatusDto } from './dto/patch-status.dto';

@Controller('api/bids')
export class BidsController {
  constructor(private readonly bids: BidsService) {}

  @Get()
  list(
    @Query('skill') skill?: string,
    @Query('stage') stage?: string,
  ) {
    return this.bids.list({ skill, stage });
  }

  @Get('detail/:bidId')
  detail(@Param('bidId') bidId: string) {
    return this.bids.getByBidId(bidId);
  }

  @Get('project/:projectId')
  byProject(@Param('projectId') projectId: string) {
    return this.bids.getByProjectId(projectId);
  }

  @Post('project/:projectId/draft')
  draft(
    @Param('projectId') projectId: string,
    @Body() body: DraftDto,
  ) {
    return this.bids.draft(projectId, body.description, body.budgetMax);
  }

  @Patch('project/:projectId/status')
  status(
    @Param('projectId') projectId: string,
    @Body() body: PatchStatusDto,
  ) {
    return this.bids.patchStatus(projectId, body.stage, body.message);
  }
}
