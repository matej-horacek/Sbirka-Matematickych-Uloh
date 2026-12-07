import { Injectable } from '@nestjs/common';
import type { AssetsRepository, NewAsset } from './assets.repository.js';
import {MockDatabase, type AssetRow} from '../../../database/mock-database.js';

@Injectable()
export class MockAssetsRepository implements AssetsRepository {
  constructor(private readonly db: MockDatabase) {}
  async findById(id: number, userId: number): Promise<AssetRow | undefined> {
    const row = this.db.assets.find((a) => a.id === id && a.uploadedBy === userId && a.deletedAt === null);
    return row ? { ...row } : undefined;
  }

  async insert(data: NewAsset): Promise<AssetRow> {
    const date = new Date();
    const assetRow: AssetRow = { ...data, id: this.db.newAssetId(), createdAt: date };
    this.db.assets.push(assetRow);
    return { ...assetRow };
  }

  async softDelete(id: number, userId: number): Promise<boolean> {
    const row = this.db.assets.find((a) => a.id === id && a.uploadedBy === userId && a.deletedAt === null);
    if (!row) return false;
    row.deletedAt = new Date();
    return true;
  }

  async rename(id: number, userId: number, name: string): Promise<AssetRow | undefined> {
    const row = this.db.assets.find((a) => a.id === id && a.uploadedBy === userId && a.deletedAt === null);
    if (!row) return undefined;
    row.name = name;
    return { ...row };
  }

  async findMany(userId: number, page: number, limit: number): Promise<{ rows: AssetRow[]; total: number }> {
    const matching: AssetRow[] = this.db.assets
      .filter((a) => a.uploadedBy === userId && a.deletedAt === null)
      // Same order as Prisma: newest first, the higher id first when two share a millisecond.
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
    return { rows: matching.slice((page - 1) * limit, page * limit), total: matching.length };
  }
}
