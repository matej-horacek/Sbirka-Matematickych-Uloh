import { z } from 'zod';

/** GET /teacher-shares/received: always what others shared with you. Every filter is optional (AND). */
export const listReceivedTeacherSharesQuery = z.object({
  targetType: z.enum(['WORKSHEET', 'PROBLEM', 'ASSET']).optional(),
  ownerId: z.string().min(1).optional(),
  sharedFrom: z.iso.datetime({ offset: true }).optional(),
  sharedTo: z.iso.datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListReceivedTeacherSharesQuery = z.infer<typeof listReceivedTeacherSharesQuery>;
