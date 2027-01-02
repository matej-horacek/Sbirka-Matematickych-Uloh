import sharp, { type Sharp } from 'sharp';
import { ApiError } from '../errors/api-error.js';
import type { ImageMimeType } from '../pipes/file-type.pipe.js';

/** Largest accepted image, width × height (all frames together when animated): a small file can unpack to a huge one. */
export const MAX_IMAGE_PIXELS = 50_000_000;

/** Same format out as in. PNG gets no `quality`: sharp would reduce its colours to a palette. */
const ENCODE: Record<ImageMimeType, (image: Sharp) => Sharp> = {
  'image/png': (image) => image.png(),
  'image/jpeg': (image) => image.jpeg({ quality: 90 }),
  'image/webp': (image) => image.webp({ quality: 90 }),
  'image/gif': (image) => image.gif(),
};

/**
 * Re-encodes an uploaded image so that no hidden data is stored: sharp drops all metadata (EXIF with the GPS
 * location, XMP, comments) unless told to keep it. Animations keep their frames.
 *   415 UNSUPPORTED_MEDIA_TYPE  the image is damaged or has more than MAX_IMAGE_PIXELS
 */
export async function cleanImage(buffer: Buffer, mimeType: ImageMimeType): Promise<Buffer> {
  try {
    // failOn 'error': many phone photos have harmless quirks that the default ('warning') would refuse.
    const image = sharp(buffer, { animated: true, failOn: 'error', limitInputPixels: MAX_IMAGE_PIXELS });
    // The rotation is stored in EXIF, so it has to be applied to the pixels before EXIF is gone.
    return await ENCODE[mimeType](image.autoOrient()).toBuffer();
  } catch {
    throw ApiError.unsupportedMediaType('The image is damaged or too large in pixels.');
  }
}
