import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { PublishRequestPage } from '@matematika/contracts';
import { CurrentUser, type CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ParseIdPipe } from '../../../common/pipes/parse-id.pipe.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { listPublishRequestsQuery, type ListPublishRequestsQuery } from '../dto/list-publish-requests.query.js';
import { PublishRequestsService } from '../services/publish-requests.service.js';

/** The author's side: what of mine waits for review, and how it ended. */
@Controller('publish-requests')
export class PublishRequestsController {
  constructor(private readonly requests: PublishRequestsService) {}

  /** listPublishRequests – the caller's own. */
  @Get()
  list(
    @CurrentUser() user: CurrentUserData,
    @Query(new ZodValidationPipe(listPublishRequestsQuery)) q: ListPublishRequestsQuery,
  ): Promise<PublishRequestPage> {
    return this.requests.list(q, user.id);
  }

  /** withdrawPublishRequest – the author, while it waits. */
  @Post(':id/withdraw')
  @HttpCode(204)
  withdraw(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<void> {
    return this.requests.withdrawOwn(user.id, id);
  }
}
