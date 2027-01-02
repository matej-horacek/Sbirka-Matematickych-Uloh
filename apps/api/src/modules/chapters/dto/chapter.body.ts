import { z } from 'zod';
import { personalName } from '../../../common/utils/personal-name.js';

/** parentId: null or left out = top level. */
export const createChapterBody = z.object({ name: personalName, parentId: z.string().nullish() }).strict();

/** A field that is left out stays as it is; `parentId: null` moves the chapter to the top level. */
export const updateChapterBody = z
  .object({ name: personalName.optional(), parentId: z.string().nullable().optional() })
  .strict();

export type CreateChapterBody = z.infer<typeof createChapterBody>;
export type UpdateChapterBody = z.infer<typeof updateChapterBody>;
