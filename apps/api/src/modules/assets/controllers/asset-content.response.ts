import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AssetContent } from '../services/assets.service.js';

/** Sends the image bytes, or 304 when the browser's copy is still valid. Shared by the teacher and student routes. */
export function sendAssetContent(
  res: Response,
  result: AssetContent,
  options: { cacheControl: string; download?: boolean },
): StreamableFile | undefined {
  res.setHeader('ETag', result.etag);
  res.setHeader('Cache-Control', options.cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (result.notModified) {
    res.status(304);
    return undefined;
  }
  return new StreamableFile(result.body, {
    type: result.mimeType,
    length: result.sizeBytes,
    disposition: `${options.download ? 'attachment' : 'inline'}; filename="${result.filename}"`,
  });
}
