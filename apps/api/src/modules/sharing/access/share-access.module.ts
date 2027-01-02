import { Module } from '@nestjs/common';
import { repositoryProvider } from '../../../config/data-source.js';
import { MockShareAccessRepository } from './repositories/mock-share-access.repository.js';
import { PrismaShareAccessRepository } from './repositories/prisma-share-access.repository.js';
import { SHARE_ACCESS_REPOSITORY } from './repositories/share-access.repository.js';
import { ShareAccessService } from './services/share-access.service.js';

// Reads the tables directly and imports no content module, so problems, worksheets and assets can all import it.
@Module({
  providers: [
    repositoryProvider(SHARE_ACCESS_REPOSITORY, MockShareAccessRepository, PrismaShareAccessRepository),
    ShareAccessService,
  ],
  exports: [ShareAccessService],
})
export class ShareAccessModule {}
