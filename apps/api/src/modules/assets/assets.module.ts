import { Module } from '@nestjs/common';
import { AssetsController } from './controllers/assets.controller.js';
import { AssetsService } from './services/assets.service.js';
import { repositoryProvider } from '../../config/data-source.js';
import { MockAssetsRepository } from './repositories/mock-assets.repository.js';
import { PrismaAssetsRepository } from './repositories/prisma-assets.repository.js';
import { ASSETS_REPOSITORY } from './repositories/assets.repository.js';
import { PublicationLinksModule } from '../publication-links/publication-links.module.js';
import { ShareAccessModule } from '../sharing/access/share-access.module.js';
import { UsersModule } from '../users/users.module.js';

@Module({
  imports: [PublicationLinksModule, UsersModule, ShareAccessModule],
  controllers: [AssetsController],
  providers: [AssetsService, repositoryProvider(ASSETS_REPOSITORY, MockAssetsRepository, PrismaAssetsRepository)],
  exports: [AssetsService],
})
export class AssetsModule {}
