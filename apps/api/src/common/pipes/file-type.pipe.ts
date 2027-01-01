/// <reference types="multer" /> -- adds Express.Multer.File to the global Express namespace
import { Injectable, PipeTransform } from '@nestjs/common';
import { fileTypeFromBuffer } from 'file-type';
import { ApiError } from '../errors/api-error.js';

/** Image types we accept, with the extension the stored file gets. */
const IMAGE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as const;

export type ImageMimeType = keyof typeof IMAGE_EXT;

/** An uploaded file whose type was read from its bytes (never from the client's Content-Type). */
export interface UploadedImage {
  file: Express.Multer.File;
  mimeType: ImageMimeType;
  ext: (typeof IMAGE_EXT)[ImageMimeType];
}

function isImageMimeType(mime: string): mime is ImageMimeType {
  return Object.hasOwn(IMAGE_EXT, mime);
}

/**
 * Checks an uploaded file is a PNG, JPEG, WebP or GIF by its magic bytes and returns it with the detected type.
 * Runs after FileInterceptor (multer) has parsed the body; the size limit belongs to multer's `limits`.
 * Usage: `@UploadedFile(FileTypeValidationPipe) image: UploadedImage`
 *   400 VALIDATION_FAILED       no file in the `file` field
 *   415 UNSUPPORTED_MEDIA_TYPE  the bytes are not one of the allowed image types
 */
@Injectable()
export class FileTypeValidationPipe implements PipeTransform<Express.Multer.File | undefined, Promise<UploadedImage>> {
  async transform(file: Express.Multer.File | undefined): Promise<UploadedImage> {
    if (!file?.buffer) throw ApiError.badRequest('file: an image is required.');

    const detected = await fileTypeFromBuffer(file.buffer);
    if (!detected || !isImageMimeType(detected.mime)) {
      throw ApiError.unsupportedMediaType('Only PNG, JPEG, WebP and GIF images are allowed.');
    }

    return { file, mimeType: detected.mime, ext: IMAGE_EXT[detected.mime] };
  }
}
