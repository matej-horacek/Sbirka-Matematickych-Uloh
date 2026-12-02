import { Injectable } from '@nestjs/common';
import type { AssetsRepository, NewAsset } from './assets.repository.js';
import {MockDatabase, type AssetRow} from '../../../database/mock-database.js';

@Injectable()
export class MockAssetsRepository implements AssetsRepository {
  constructor(private readonly db: MockDatabase) {}
  async findById(id: number, userId: number): Promise<AssetRow | undefined> {
    const row = this.db.assets.find((a) => a.id === id && a.uploadedBy === userId);
    return row ? { ...row } : undefined;
  }

  async insert(data: NewAsset): Promise<AssetRow> {
    const date = new Date();
    const assetRow: AssetRow = { ...data, id: this.db.newAssetId(), createdAt: date };
    this.db.assets.push(assetRow);
    return { ...assetRow };
  }

  async softDelete(id: number): Promise<void> {
    const now = new Date();
    const row = this.db.assets.find((a) => a.id === id);
    if (row) { row.deletedAt = now; }
  }

  async findMany(userId: number, page: number, limit: number): Promise<{ rows: AssetRow[]; total: number }> {
    const matching: AssetRow[] = this.db.assets
      .filter((a) => a.uploadedBy === userId && a.deletedAt === null)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return { rows: matching.slice((page - 1) * limit, page * limit), total: matching.length };
  }
}
