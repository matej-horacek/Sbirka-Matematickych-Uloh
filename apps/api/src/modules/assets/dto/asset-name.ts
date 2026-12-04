import path from "node:path";
import {z} from "zod";

const MAX_NAME_LENGTH = 200;

/**
 * An image's name (contract: AssetName). Trimmed before the length check, so "   " is refused.
 * Own schema instead of the generated zAssetName: that one does not trim.
 */
export const assetName = z.string().trim().min(1).max(MAX_NAME_LENGTH);

/** POST /assets: the text fields of the multipart body. Only `name`; any other field is a 400. */
export const uploadAssetBody = z.object({name: assetName.optional()}).strict();
export type UploadAssetBody = z.infer<typeof uploadAssetBody>;

/** PATCH /assets/{id}. */
export const updateAssetBody = z.object({name: assetName}).strict();
export type UpdateAssetBody = z.infer<typeof updateAssetBody>;

/**
 * Default name from the uploaded file's name: "triangle.png" → "triangle".
 * Cut to the max length; "image" when nothing is left (no name, or only an extension like ".png").
 */
export function nameFromFilename(filename: string | undefined): string {
  // Not path.extname: it treats ".png" as a hidden file without an extension.
  const base = path.basename(filename ?? '').replace(/\.[^.]*$/, '').trim();
  return base.slice(0, MAX_NAME_LENGTH).trim() || 'image';
}
