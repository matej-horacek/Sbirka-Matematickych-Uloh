import { z } from 'zod';

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);

export const listContentQuery = z.object({
  status: z.enum(['PUBLISHED', 'WITHDRAWN', 'BLOCKED']).optional(),
  page,
  limit,
});
export type ListContentQuery = z.infer<typeof listContentQuery>;

export const listUsersQuery = z.object({
  q: z.string().trim().min(1).max(255).optional(),
  role: z.enum(['REGISTERED_TEACHER', 'VERIFIED_TEACHER', 'TRUSTED_TEACHER', 'ADMIN', 'SUPERADMIN']).optional(),
  status: z.enum(['ACTIVE', 'BLOCKED']).optional(),
  page,
  limit,
});
export type ListUsersQuery = z.infer<typeof listUsersQuery>;

export const listModerationLogQuery = z.object({
  targetType: z.enum(['PROBLEM', 'WORKSHEET', 'ASSET', 'USER']).optional(),
  targetId: z.string().optional(),
  page,
  limit,
});
export type ListModerationLogQuery = z.infer<typeof listModerationLogQuery>;

/** The `{type}` part of /admin/content/{type}. */
export const contentType = z.enum(['problems', 'worksheets', 'assets']);
export type ContentType = z.infer<typeof contentType>;
