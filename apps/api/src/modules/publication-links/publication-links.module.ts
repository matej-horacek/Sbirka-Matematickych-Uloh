import { Module } from '@nestjs/common';
import { repositoryProvider } from '../../config/data-source.js';
import { MockPublicationLinksRepository } from './repositories/mock-publication-links.repository.js';
import { PrismaPublicationLinksRepository } from './repositories/prisma-publication-links.repository.js';
import { PUBLICATION_LINKS_REPOSITORY } from './repositories/publication-links.repository.js';
import { PublicationLinksService } from './publication-links.service.js';

/**
 * The working row → public copy links (D-54), on their own so that the problems, worksheets and assets
 * modules (which show `publication` on a detail) and the publication module (which writes them) can all use
 * them without importing each other. Data access only: the decisions are in the publication module.
 */
@Module({
  providers: [
    PublicationLinksService,
    repositoryProvider(PUBLICATION_LINKS_REPOSITORY, MockPublicationLinksRepository, PrismaPublicationLinksRepository),
  ],
  exports: [PublicationLinksService],
})
export class PublicationLinksModule {}
