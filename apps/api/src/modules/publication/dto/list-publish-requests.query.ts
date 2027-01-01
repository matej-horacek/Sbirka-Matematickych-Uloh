import { z } from 'zod';

export const listPublishRequestsQuery = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']).optional(),
  targetType: z.enum(['PROBLEM', 'WORKSHEET', 'ASSET']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListPublishRequestsQuery = z.infer<typeof listPublishRequestsQuery>;
