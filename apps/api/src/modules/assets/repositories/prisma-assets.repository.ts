import {Injectable} from "@nestjs/common";
import type {AssetsRepository, NewAsset} from "./assets.repository.js";
import type {AssetRow} from "../../../database/mock-database.js";
import {PrismaService} from "../../../database/prisma.service.js";
import type {asset, Prisma} from '../../../generated/prisma/client.js';


export function toAssetRow(row: asset): AssetRow
{
  return {
    id: row.id,
    mimeType: row.mime_type as AssetRow['mimeType'],
    storageKey: row.storage_key,
    name: row.name,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    status: row.status,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
    deletedAt: row.deleted_at
  }
}

@Injectable()
export class PrismaAssetsRepository implements AssetsRepository {
  constructor(private readonly prisma: PrismaService ) {
  }


  async findById(id: number, userId: number): Promise<AssetRow | undefined> {
    const row = await this.prisma.asset.findFirst({
          where: {
            id: id,
            uploaded_by: userId,
            deleted_at: null
          }
        })
      return row ? toAssetRow(row) : undefined;
    }
    async insert(asset: NewAsset): Promise<AssetRow> {
      const created = await this.prisma.asset.create({
        data: {
          mime_type: asset.mimeType,
          storage_key: asset.storageKey,
          name: asset.name,
          uploaded_by: asset.uploadedBy,
          size_bytes: asset.sizeBytes,
          sha256: asset.sha256,
          status: asset.status,
          type: 'IMAGE'
        }
      })
      return toAssetRow(created);
    }
    /** updateMany, not update: a row that does not match (foreign, missing, already deleted) gives count 0 instead of throwing. */
    async softDelete(id: number, userId: number): Promise<boolean> {
      const { count } = await this.prisma.asset.updateMany({
        where: { id: id, uploaded_by: userId, deleted_at: null },
        data: {
          deleted_at: new Date()
        }
      })
      return count === 1;
    }
    /** Same updateMany pattern as softDelete (owner in the WHERE), then reads the renamed row back. */
    async rename(id: number, userId: number, name: string): Promise<AssetRow | undefined> {
      const { count } = await this.prisma.asset.updateMany({
        where: { id, uploaded_by: userId, deleted_at: null },
        data: { name },
      });
      return count === 1 ? this.findById(id, userId) : undefined;
    }
    async findMany(userId: number, page: number, limit: number): Promise<{ rows: AssetRow[]; total: number; }> {
      const where: Prisma.assetWhereInput = {
        uploaded_by: userId,
        deleted_at: null,
      };

      const [rows, total] = await this.prisma.$transaction([
          this.prisma.asset.findMany({
            where,
            orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
            skip: (page - 1) * limit,
            take: limit,
          }),
          this.prisma.asset.count({ where }),
        ]);

      return { rows: rows.map((a)=> toAssetRow(a)), total: total };
    }

}
