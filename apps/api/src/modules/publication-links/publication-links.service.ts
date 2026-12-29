import { Inject, Injectable } from '@nestjs/common';
import type { PublicationRow } from '../../database/mock-database.js';
import {
  PUBLICATION_LINKS_REPOSITORY,
  type PublicationKind,
  type PublicationLinksRepository,
} from './repositories/publication-links.repository.js';

/** Facade of the links (D-54). Other modules use this, never the repository. */
@Injectable()
export class PublicationLinksService {
  constructor(@Inject(PUBLICATION_LINKS_REPOSITORY) private readonly repo: PublicationLinksRepository) {}

  async findByWorkingId(kind: PublicationKind, workingId: number): Promise<PublicationRow | undefined> {
    return (await this.repo.findManyByWorkingIds(kind, [workingId])).get(workingId);
  }

  findManyByWorkingIds(kind: PublicationKind, workingIds: number[]): Promise<Map<number, PublicationRow>> {
    return workingIds.length ? this.repo.findManyByWorkingIds(kind, workingIds) : Promise.resolve(new Map());
  }

  findByPublicId(kind: PublicationKind, publicId: number): Promise<PublicationRow | undefined> {
    return this.repo.findByPublicId(kind, publicId);
  }

  recordFirstPublish(kind: PublicationKind, workingId: number, publicId: number): Promise<PublicationRow> {
    return this.repo.recordFirstPublish(kind, workingId, publicId);
  }

  markRepublished(kind: PublicationKind, workingId: number): Promise<void> {
    return this.repo.markRepublished(kind, workingId);
  }
}
