import type { Asset } from '@matematika/contracts';
import type { AssetRow } from '../../../database/mock-database.js';
import { encodeId } from '../../../common/utils/ids.js';

/**
 * Where the client fetches the image bytes (GET /assets/{id}/content), as a path from the site root.
 * The server builds it so the client never has to: once files move to R2/a CDN, only this changes.
 */
export function assetContentUrl(publicId: string): string {
  return `/api/v1/assets/${publicId}/content`;
}

export function toAsset(row: AssetRow): Asset {
  const id = encodeId(row.id);
  return {
    id,
    name: row.name,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt.toISOString(),
    contentUrl: assetContentUrl(id),
  };
}
