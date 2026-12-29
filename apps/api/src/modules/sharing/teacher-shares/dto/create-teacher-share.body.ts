import { z } from 'zod';

/** POST /teacher-shares. Emails are stored in lower case (registration lowercases them), so the lookup is exact. */
export const createTeacherShareBody = z
  .object({
    targetType: z.enum(['WORKSHEET', 'PROBLEM', 'ASSET']),
    targetId: z.string().min(1),
    recipientEmail: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  })
  .strict();

export type CreateTeacherShareBody = z.infer<typeof createTeacherShareBody>;
