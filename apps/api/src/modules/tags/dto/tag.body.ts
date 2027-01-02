import { z } from 'zod';
import { personalName } from '../../../common/utils/personal-name.js';

/** POST /tags and PATCH /tags/{id}: a tag has nothing but a name. */
export const tagBody = z.object({ name: personalName }).strict();

export type TagBody = z.infer<typeof tagBody>;
