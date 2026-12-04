import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDisk, StorageDisk } from '@nestjs/storage';
import { ASSETS_REPOSITORY, type AssetsRepository } from '../repositories/assets.repository.js';
import type { AssetRow } from '../../../database/mock-database.js';

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const;

@Injectable()
export class AssetsService {
  constructor(
    @Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepository,
    @InjectDisk() private readonly disk: StorageDisk,
  ) {}

  async upload(file: Express.Multer.File, userId: number): Promise<AssetRow> {
    const mimeType = file.mimetype as keyof typeof EXT; // already checked by FileTypeValidator
    const storageKey = `assets/${randomUUID()}.${EXT[mimeType]}`;

    await this.disk.put(storageKey, file.buffer);
    try {
      return await this.repo.insert({
        storageKey,
        mimeType,
        sizeBytes: file.size,
        sha256: createHash('sha256').update(file.buffer).digest('hex'),
        status: 'READY',
        uploadedBy: userId,
        deletedAt: null,
      });
    } catch (err) {
      await this.disk.delete(storageKey).catch(() => {}); // don't leave an orphan file
      throw err;
    }
  }
}
