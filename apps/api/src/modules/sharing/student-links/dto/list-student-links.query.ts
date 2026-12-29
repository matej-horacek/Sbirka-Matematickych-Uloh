import { z } from 'zod';

/**
 * GET /student-links: always your own links, optionally for one worksheet.
 * status=ACTIVE (default) hides revoked and expired links; ALL shows them too.
 */
export const listStudentLinksQuery = z.object({
  worksheetId: z.string().min(1).optional(),
  status: z.enum(['ACTIVE', 'ALL']).default('ACTIVE'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListStudentLinksQuery = z.infer<typeof listStudentLinksQuery>;
