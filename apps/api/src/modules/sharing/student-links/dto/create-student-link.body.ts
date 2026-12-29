import { z } from 'zod';

/**
 * POST /student-links. `expiresAt` is required but may be null (= no expiry), so the client always
 * decides explicitly; the 1 minute … 365 days window is checked in the service (needs "now").
 * An empty label ("" or only spaces) is stored as null.
 */
export const createStudentLinkBody = z
  .object({
    worksheetId: z.string().min(1),
    expiresAt: z.iso.datetime({ offset: true }).nullable(),
    label: z
      .string()
      .trim()
      .max(60)
      .nullish()
      .transform((v) => v || null),
  })
  .strict();

export type CreateStudentLinkBody = z.infer<typeof createStudentLinkBody>;
