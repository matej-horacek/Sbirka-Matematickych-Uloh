import {Injectable} from "@nestjs/common";
import type {AssetListFilter, AssetsRepository, NewAsset, NewAssetCopy} from "./assets.repository.js";
import type {AssetRow} from "../../../database/mock-database.js";
import {PrismaService} from "../../../database/prisma.service.js";
import type {Prisma} from '../../../generated/prisma/client.js';
import {toSourceRow} from '../../problems/repositories/prisma-problems.repository.js';

/** Every query that returns an asset passes this as `include`, so `toAssetRow` gets the content_source. */
export const ASSET_INCLUDE = { content_source: true } satisfies Prisma.assetInclude;

export type AssetWithRelations = Prisma.assetGetPayload<{ include: typeof ASSET_INCLUDE }>;

export function toAssetRow(row: AssetWithRelations): AssetRow
{
  return {
    id: row.id,
    mimeType: row.mime_type as AssetRow['mimeType'],
    storageKey: row.storage_key,
    name: row.name,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    status: row.status,
    publishStatus: row.publish_status,
    uploadedBy: row.uploaded_by,
    source: row.content_source ? toSourceRow(row.content_source) : null,
    createdAt: row.created_at,
    deletedAt: row.deleted_at
  }
}

@Injectable()
export class PrismaAssetsRepository implements AssetsRepository {
  constructor(private readonly prisma: PrismaService ) {
  }


  async findById(id: number, userId: number): Promise<AssetRow | undefined> {
    const row = await this.prisma.db.asset.findFirst({
          where: {
            id: id,
            uploaded_by: userId,
            deleted_at: null
          },
          include: ASSET_INCLUDE,
        })
      return row ? toAssetRow(row) : undefined;
    }
    async insert(asset: NewAsset): Promise<AssetRow> {
      const created = await this.prisma.db.asset.create({
        data: {
          mime_type: asset.mimeType,
          storage_key: asset.storageKey,
          name: asset.name,
          uploaded_by: asset.uploadedBy,
          size_bytes: asset.sizeBytes,
          sha256: asset.sha256,
          status: asset.status,
          type: 'IMAGE'
        },
        include: ASSET_INCLUDE,
      })
      return toAssetRow(created);
    }
    /** updateMany, not update: a row that does not match (foreign, missing, already deleted) gives count 0 instead of throwing. */
    async softDelete(id: number, userId: number): Promise<boolean> {
      const { count } = await this.prisma.db.asset.updateMany({
        where: { id: id, uploaded_by: userId, deleted_at: null },
        data: {
          deleted_at: new Date()
        }
      })
      return count === 1;
    }
    /** Same updateMany pattern as softDelete (owner in the WHERE), then reads the renamed row back. */
    async rename(id: number, userId: number, name: string): Promise<AssetRow | undefined> {
      const { count } = await this.prisma.db.asset.updateMany({
        where: { id, uploaded_by: userId, deleted_at: null },
        data: { name },
      });
      return count === 1 ? this.findById(id, userId) : undefined;
    }
    async findMany(filter: AssetListFilter, page: number, limit: number): Promise<{ rows: AssetRow[]; total: number; }> {
      const where: Prisma.assetWhereInput =
        filter === 'public'
          ? { deleted_at: null, publish_status: 'PUBLISHED', user: { status: 'ACTIVE' } }
          : 'publicCopies' in filter
          ? { deleted_at: null, publish_status: { in: [...filter.publicCopies] } }
          : { uploaded_by: filter.uploadedBy, deleted_at: null, publish_status: 'PRIVATE' };

      const [rows, total] = await this.prisma.$transaction([
          this.prisma.asset.findMany({
            where,
            orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
            skip: (page - 1) * limit,
            take: limit,
            include: ASSET_INCLUDE,
          }),
          this.prisma.asset.count({ where }),
        ]);

      return { rows: rows.map((a)=> toAssetRow(a)), total: total };
    }


    async findVisible(id: number, userId: number): Promise<AssetRow | undefined> {
      const row = await this.prisma.db.asset.findFirst({
        where: {
          id,
          deleted_at: null,
          OR: [
            { uploaded_by: userId },
            { publish_status: 'PUBLISHED' },
            { teacher_share: { is: { recipients: { some: { user_id: userId } } } } },
          ],
        },
        include: ASSET_INCLUDE,
      });
      return row ? toAssetRow(row) : undefined;
    }

    async findWorkingByStorageKey(userId: number, storageKey: string): Promise<AssetRow | undefined> {
      const row = await this.prisma.db.asset.findFirst({
        where: { uploaded_by: userId, storage_key: storageKey, deleted_at: null, publish_status: 'PRIVATE' },
        orderBy: { id: 'asc' },
        include: ASSET_INCLUDE,
      });
      return row ? toAssetRow(row) : undefined;
    }

    async findByIds(ids: number[]): Promise<AssetRow[]> {
      if (ids.length === 0) return [];
      const rows = await this.prisma.db.asset.findMany({
        where: { id: { in: ids }, deleted_at: null },
        include: ASSET_INCLUDE,
      });
      return rows.map(toAssetRow);
    }

    /** content_source first (if any), then the asset row that points at it; one transaction. */
    async insertCopy(data: NewAssetCopy): Promise<AssetRow> {
      return this.prisma.inTransaction(async (tx) => {
        const source = data.source
          ? await tx.content_source.create({
              data: {
                origin_type: data.source.originType,
                source_citation_text: data.source.sourceCitationText,
                license_id: data.source.licenseId,
                license_note: data.source.licenseNote,
                citation_audience: data.source.citationAudience,
                show_in_web: data.source.showInWeb,
                show_in_pdf: data.source.showInPdf,
              },
            })
          : null;
        const created = await tx.asset.create({
          data: {
            storage_key: data.storageKey,
            name: data.name,
            type: 'IMAGE',
            mime_type: data.mimeType,
            size_bytes: data.sizeBytes,
            sha256: data.sha256,
            status: data.status,
            publish_status: data.publishStatus,
            uploaded_by: data.uploadedBy,
            source_id: source?.id ?? null,
            deleted_at: data.deletedAt,
          },
          include: ASSET_INCLUDE,
        });
        return toAssetRow(created);
      });
    }

    async update(id: number, data: Partial<Pick<AssetRow, 'name' | 'publishStatus'>>): Promise<AssetRow> {
      const row = await this.prisma.db.asset.update({
        where: { id },
        data: {
          ...(data.name !== undefined && { name: data.name }),
          ...(data.publishStatus !== undefined && { publish_status: data.publishStatus }),
        },
        include: ASSET_INCLUDE,
      });
      return toAssetRow(row);
    }
}
