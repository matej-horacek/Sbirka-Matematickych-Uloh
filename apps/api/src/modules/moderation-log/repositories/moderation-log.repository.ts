import type { ModerationLogRow } from '../../../database/mock-database.js';

export const MODERATION_LOG_REPOSITORY = Symbol('MODERATION_LOG_REPOSITORY');

export type NewModerationLog = Omit<ModerationLogRow, 'id' | 'createdAt'>;

export interface ModerationLogFilter {
  targetType?: ModerationLogRow['targetType'];
  targetId?: number;
  action?: ModerationLogRow['action'];
}

/** Data access for the moderation log. Rows are only added, never changed. Implementations: Mock…, Prisma… */
export interface ModerationLogRepository {
  insert(data: NewModerationLog): Promise<void>;
  /** Newest first. */
  findMany(
    filter: ModerationLogFilter,
    page: number,
    limit: number,
  ): Promise<{ rows: ModerationLogRow[]; total: number }>;
}
