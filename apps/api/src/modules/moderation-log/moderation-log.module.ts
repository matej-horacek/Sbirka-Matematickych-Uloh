import { Module } from '@nestjs/common';
import { repositoryProvider } from '../../config/data-source.js';
import { ModerationLogService } from './moderation-log.service.js';
import { MockModerationLogRepository } from './repositories/mock-moderation-log.repository.js';
import { MODERATION_LOG_REPOSITORY } from './repositories/moderation-log.repository.js';
import { PrismaModerationLogRepository } from './repositories/prisma-moderation-log.repository.js';

// On its own, because both the publication module (reviews) and the admin module write to it.
@Module({
  providers: [
    repositoryProvider(MODERATION_LOG_REPOSITORY, MockModerationLogRepository, PrismaModerationLogRepository),
    ModerationLogService,
  ],
  exports: [ModerationLogService],
})
export class ModerationLogModule {}
