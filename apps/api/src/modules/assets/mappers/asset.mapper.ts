import type { Asset, AssetRef, Publication } from '@matematika/contracts';
import type { AssetRow } from '../../../database/mock-database.js';
import { encodeId } from '../../../common/utils/ids.js';

/**
 * Where the client fetches the image bytes (GET /assets/{id}/content), as a path from the site root.
 * The server builds it so the client never has to: once files move to R2/a CDN, only this changes.
 */
export function assetContentUrl(publicId: string): string {
  return `/api/v1/assets/${publicId}/content`;
}

/** Builds an image's contentUrl from its public id. */
export type ContentUrl = (publicId: string) => string;

/** The part of an image a problem needs to show it. Students get their own `contentUrl` (no login). */
export function toAssetRef(row: AssetRow, contentUrl: ContentUrl = assetContentUrl): AssetRef {
  const id = encodeId(row.id);
  return { id, mimeType: row.mimeType, contentUrl: contentUrl(id) };
}

/** `publication` undefined = left out (lists, other teachers, public copies), null = never published. */
export function toAsset(row: AssetRow, publication?: Publication | null): Asset {
  const id = encodeId(row.id);
  return {
    ...(publication !== undefined && { publication }),
    id,
    name: row.name,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt.toISOString(),
    contentUrl: assetContentUrl(id),
  };
}
