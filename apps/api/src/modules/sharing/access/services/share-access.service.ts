import { Inject, Injectable } from '@nestjs/common';
import { isShownWithoutResult } from '../../../problems/domain/problem-text.js';
import { SHARE_ACCESS_REPOSITORY, type ShareAccessRepository } from '../repositories/share-access.repository.js';

export interface SharedItem {
  type: 'PROBLEM' | 'WORKSHEET' | 'ASSET';
  id: number;
}

/**
 * What a share opens, for teacher shares and student links alike (D-70): the shared item and everything it shows
 * right now. Worksheet → its problems and sets → set parts → their images. Answered from the bottom up: what holds
 * this item, and is one of those shared? So sharing a part never opens its set.
 *
 * It says nothing about the item itself (deleted, published, banned author): the caller checks that.
 */
@Injectable()
export class ShareAccessService {
  constructor(@Inject(SHARE_ACCESS_REPOSITORY) private readonly repo: ShareAccessRepository) {}

  /** Teacher shares: whether the item, or something that shows it, is shared with this teacher. */
  async isSharedWithTeacher(item: SharedItem, userId: number): Promise<boolean> {
    if (item.type === 'WORKSHEET') {
      return this.repo.isAnySharedWith({ assetIds: [], problemIds: [], worksheetIds: [item.id] }, userId);
    }
    const isImage = item.type === 'ASSET';
    const problemIds = isImage ? (await this.repo.findImageUses(item.id)).map((u) => u.problemId) : [item.id];
    return this.repo.isAnySharedWith(
      { assetIds: isImage ? [item.id] : [], ...(await this.withHolders(problemIds)) },
      userId,
    );
  }

  /**
   * Student links and the admin review: whether this worksheet shows the image. Students don't see results, so for
   * them (`withResults: false`) an image that is only in a result doesn't count.
   */
  async worksheetShowsImage(worksheetId: number, assetId: number, options: { withResults: boolean }): Promise<boolean> {
    const uses = (await this.repo.findImageUses(assetId)).filter(
      (u) => options.withResults || isShownWithoutResult(assetId, u.placement, u.assignment),
    );
    return (await this.withHolders(uses.map((u) => u.problemId))).worksheetIds.includes(worksheetId);
  }

  /** These problems, the sets they are in, and the worksheets that hold any of them. */
  private async withHolders(ids: number[]): Promise<{ problemIds: number[]; worksheetIds: number[] }> {
    if (ids.length === 0) return { problemIds: [], worksheetIds: [] };
    const problemIds = [...ids, ...(await this.repo.findSetIds(ids))];
    return { problemIds, worksheetIds: await this.repo.findWorksheetIds(problemIds) };
  }
}
