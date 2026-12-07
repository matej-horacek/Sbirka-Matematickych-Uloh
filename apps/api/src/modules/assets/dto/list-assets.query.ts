import {z} from "zod";

/** GET /assets: only paging (the contract has no scope; the list is always your own library). */
export const listAssetsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListAssetsQuery = z.infer<typeof listAssetsQuery>;
