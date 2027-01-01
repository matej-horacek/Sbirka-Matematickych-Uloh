import type { PublishRequestRow } from '../../../database/mock-database.js';

export const PUBLISH_REQUESTS_REPOSITORY = Symbol('PUBLISH_REQUESTS_REPOSITORY');

export type PublishTargetType = PublishRequestRow['targetType'];
export type PublishRequestStatus = PublishRequestRow['status'];

export type NewPublishRequest = Pick<
  PublishRequestRow,
  'requesterId' | 'targetType' | 'targetId' | 'targetName' | 'licenseId' | 'fingerprint'
>;

export interface PublishRequestFilter {
  requesterId?: number;
  status?: PublishRequestStatus;
  targetType?: PublishTargetType;
}

/** Data access for publish requests. Only queries, no decisions. Implementations: Mock…, Prisma… */
export interface PublishRequestsRepository {
  findById(id: number): Promise<PublishRequestRow | undefined>;
  /** Oldest first for PENDING (a queue), otherwise newest first. */
  findMany(
    filter: PublishRequestFilter,
    page: number,
    limit: number,
  ): Promise<{ rows: PublishRequestRow[]; total: number }>;
  insert(data: NewPublishRequest): Promise<PublishRequestRow>;
  /** PENDING → `status` as one atomic step. False when it is not PENDING any more (someone else was faster). */
  resolve(
    id: number,
    data: { status: Exclude<PublishRequestStatus, 'PENDING'>; resolvedBy: number | null; reason: string | null },
  ): Promise<boolean>;
  /** Every PENDING request for this target → WITHDRAWN. */
  withdrawPending(targetType: PublishTargetType, targetId: number): Promise<void>;
}
