import { Module } from '@nestjs/common';
import { repositoryProvider } from '../../config/data-source.js';
import { AssetsModule } from '../assets/assets.module.js';
import { LicensesModule } from '../licenses/licenses.module.js';
import { ModerationLogModule } from '../moderation-log/moderation-log.module.js';
import { ProblemsModule } from '../problems/problems.module.js';
import { PublicationLinksModule } from '../publication-links/publication-links.module.js';
import { UsersModule } from '../users/users.module.js';
import { WorksheetsModule } from '../worksheets/worksheets.module.js';
import { PublicationController } from './controllers/publication.controller.js';
import { PublishRequestsController } from './controllers/publish-requests.controller.js';
import { MockPublishRequestsRepository } from './repositories/mock-publish-requests.repository.js';
import { PrismaPublishRequestsRepository } from './repositories/prisma-publish-requests.repository.js';
import { PUBLISH_REQUESTS_REPOSITORY } from './repositories/publish-requests.repository.js';
import { PublicationService } from './services/publication.service.js';
import { PublishRequestsService } from './services/publish-requests.service.js';
import { ReviewService } from './services/review.service.js';

@Module({
  imports: [
    ProblemsModule,
    WorksheetsModule,
    AssetsModule,
    LicensesModule,
    PublicationLinksModule,
    UsersModule,
    ModerationLogModule,
  ],
  controllers: [PublicationController, PublishRequestsController],
  providers: [
    repositoryProvider(PUBLISH_REQUESTS_REPOSITORY, MockPublishRequestsRepository, PrismaPublishRequestsRepository),
    PublicationService,
    PublishRequestsService,
    ReviewService,
  ],
  exports: [PublishRequestsService, ReviewService],
})
export class PublicationModule {}
