import {z} from "zod";

/**
 * GET /assets/{id}/content. `download=true` only switches Content-Disposition to attachment.
 * Not z.coerce.boolean(): that turns the string "false" into true.
 */
export const assetContentQuery = z.object({
  download: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
});

export type AssetContentQuery = z.infer<typeof assetContentQuery>;
