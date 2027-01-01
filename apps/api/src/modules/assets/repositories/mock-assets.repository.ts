import { Injectable } from '@nestjs/common';
import type { AssetListFilter, AssetsRepository, NewAsset, NewAssetCopy } from './assets.repository.js';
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
    const assetRow: AssetRow = { ...data, publishStatus: 'PRIVATE', source: null, id: this.db.newAssetId(), createdAt: date };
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

  async findMany(filter: AssetListFilter, page: number, limit: number): Promise<{ rows: AssetRow[]; total: number }> {
    const matching: AssetRow[] = this.db.assets
      .filter(
        (a) =>
          a.deletedAt === null &&
          (filter === 'public'
            ? a.publishStatus === 'PUBLISHED' && this.db.isActiveUser(a.uploadedBy)
            : 'publicCopies' in filter
              ? filter.publicCopies.includes(a.publishStatus)
              : a.uploadedBy === filter.uploadedBy && a.publishStatus === 'PRIVATE'),
      )
      // Same order as Prisma: newest first, the higher id first when two share a millisecond.
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
    return { rows: matching.slice((page - 1) * limit, page * limit), total: matching.length };
  }

  async findVisible(id: number, userId: number): Promise<AssetRow | undefined> {
    const sharedWithMe = (assetId: number) => {
      const share = this.db.teacherShares.find((s) => s.assetId === assetId);
      return !!share && this.db.shareRecipients.some((r) => r.shareId === share.id && r.userId === userId);
    };
    const row = this.db.assets.find(
      (a) =>
        a.id === id &&
        a.deletedAt === null &&
        (a.uploadedBy === userId || a.publishStatus === 'PUBLISHED' || sharedWithMe(a.id)),
    );
    return row ? { ...row } : undefined;
  }

  async findByIds(ids: number[]): Promise<AssetRow[]> {
    return this.db.assets.filter((a) => ids.includes(a.id) && a.deletedAt === null).map((a) => ({ ...a }));
  }

  async findWorkingByStorageKey(userId: number, storageKey: string): Promise<AssetRow | undefined> {
    const row = this.db.assets.find(
      (a) =>
        a.uploadedBy === userId &&
        a.storageKey === storageKey &&
        a.deletedAt === null &&
        a.publishStatus === 'PRIVATE',
    );
    return row ? { ...row } : undefined;
  }

  async insertCopy(data: NewAssetCopy): Promise<AssetRow> {
    const row: AssetRow = { ...data, source: data.source && { ...data.source }, id: this.db.newAssetId(), createdAt: new Date() };
    this.db.assets.push(row);
    return { ...row };
  }

  async update(id: number, data: Partial<Pick<AssetRow, 'name' | 'publishStatus'>>): Promise<AssetRow> {
    const row = this.db.assets.find((a) => a.id === id)!;
    Object.assign(row, data);
    return { ...row };
  }
}
