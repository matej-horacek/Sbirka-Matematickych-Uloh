import { z } from 'zod';

/**
 * GET /teacher-shares: always your own shares. Every filter is optional and they combine (AND).
 * targetId needs targetType: ids are per table, so an id alone does not say which item it is.
 */
export const listTeacherSharesQuery = z
  .object({
    targetType: z.enum(['WORKSHEET', 'PROBLEM', 'ASSET']).optional(),
    targetId: z.string().min(1).optional(),
    recipientId: z.string().min(1).optional(),
    sharedFrom: z.iso.datetime({ offset: true }).optional(),
    sharedTo: z.iso.datetime({ offset: true }).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((q) => q.targetId === undefined || q.targetType !== undefined, {
    message: 'targetId needs targetType.',
    path: ['targetType'],
  });

export type ListTeacherSharesQuery = z.infer<typeof listTeacherSharesQuery>;
