import {z} from "zod";

/** GET /assets: scope=mine (default) is your own library, scope=public the published images of everyone. */
export const listAssetsQuery = z.object({
  scope: z.enum(['mine', 'public']).default('mine'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListAssetsQuery = z.infer<typeof listAssetsQuery>;
