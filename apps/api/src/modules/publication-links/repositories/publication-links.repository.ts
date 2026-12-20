import type { PublicationRow } from '../../../database/mock-database.js';

export const PUBLICATION_LINKS_REPOSITORY = Symbol('PUBLICATION_LINKS_REPOSITORY');

/** Which `<x>_publication` table (D-54). */
export type PublicationKind = 'problem' | 'worksheet' | 'asset';

/** Data access for the working row → public copy links. Only queries, no decisions. Implementations: Mock…, Prisma… */
export interface PublicationLinksRepository {
  /** The links of these working rows, by working row id; rows never published are missing. */
  findManyByWorkingIds(kind: PublicationKind, workingIds: number[]): Promise<Map<number, PublicationRow>>;
  /** The link that points at this public copy, if any. */
  findByPublicId(kind: PublicationKind, publicId: number): Promise<PublicationRow | undefined>;
  /** First publish: the link, with publishedAt = updatedAt = now. */
  recordFirstPublish(kind: PublicationKind, workingId: number, publicId: number): Promise<PublicationRow>;
  /** Every later publish: updatedAt = now (also when nothing changed, see isUpToDate). */
  markRepublished(kind: PublicationKind, workingId: number): Promise<void>;
}
