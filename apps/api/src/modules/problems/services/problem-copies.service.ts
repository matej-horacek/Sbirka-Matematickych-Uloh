import { Inject, Injectable } from '@nestjs/common';
import type { ProblemRow } from '../../../database/mock-database.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import { AssetsService } from '../../assets/services/assets.service.js';
import { isWorkingRow } from '../../publication-links/domain/working-row.js';
import { UsersService } from '../../users/services/users.service.js';
import { sourceForCopy } from '../domain/copy-rules.js';
import { removeImages, replaceImageIds } from '../domain/problem-text.js';
import {
  PROBLEMS_REPOSITORY,
  type AttachmentData,
  type ProblemsRepository,
} from '../repositories/problems.repository.js';
import { numbered } from './problem-attachments.service.js';
import { ProblemRelationsService } from './problem-relations.service.js';

export interface CopyTarget {
  /** Copy as a child of this set; omit for a standalone copy. */
  parentId?: number;
  position?: string;
}

/**
 * One reusable copy method: the copy endpoint, `copyFromId` in sets, and later
 * adding foreign problems to worksheets all go through it.
 */
@Injectable()
export class ProblemCopiesService {
  constructor(
    @Inject(PROBLEMS_REPOSITORY) private readonly repo: ProblemsRepository,
    private readonly relations: ProblemRelationsService,
    private readonly users: UsersService,
    private readonly assets: AssetsService,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
  ) {}

  /** The copy has its own images too: the caller's own rows that share the stored files (D-68). All or nothing. */
  copy(callerId: number, original: ProblemRow, target: CopyTarget = {}): Promise<ProblemRow> {
    return this.tx.run(() => this.copyRows(callerId, original, target));
  }

  private async copyRows(callerId: number, original: ProblemRow, target: CopyTarget): Promise<ProblemRow> {
    const callerOwns = original.authorId === callerId;
    const authorName = (await this.users.refsByIds([original.authorId])).get(original.authorId)?.displayName ?? '?';
    const { tagIds, chapterIds } = await this.relations.forCopy(original.tagIds, original.chapterIds, callerOwns);

    const images = await this.copyImages(callerId, original);
    const copy = await this.repo.insert({
      name: original.name,
      // An assignment is never empty, also when its only image could not be copied.
      assignment: images.inText(original.assignment) || '–',
      result: original.result === null ? null : images.inText(original.result),
      languageCode: original.languageCode,
      difficulty: original.difficulty,
      authorId: callerId,
      publishStatus: 'PRIVATE',
      version: 1,
      minorVersion: 0,
      lockVersion: 1,
      parentId: target.parentId ?? null,
      position: target.position ?? null,
      originalProblemId: original.id,
      originalProblemVersion: original.version,
      source: sourceForCopy(original.source, authorName, callerOwns),
      tagIds,
      chapterIds,
    });
    if (images.attachments.length) await this.repo.replaceAttachments(copy.id, images.attachments);

    // Copying a set copies all its children. Copying a child gives a standalone problem.
    if (target.parentId === undefined) {
      for (const child of await this.repo.findChildren(original.id)) {
        await this.copyRows(callerId, child, { parentId: copy.id, position: child.position ?? undefined });
      }
    }
    return copy;
  }

  /**
   * The caller's own image for each image of the original, and the text with their ids. An image that is deleted or
   * blocked by an admin is left out, also from the text.
   */
  private async copyImages(
    callerId: number,
    original: ProblemRow,
  ): Promise<{ attachments: AttachmentData[]; inText: (text: string) => string }> {
    const rows = await this.repo.findAttachments([original.id]);
    const assets = await this.assets.rowsByIds(rows.map((r) => r.assetId));
    const ownIds = new Map<number, number>();
    for (const asset of assets.values()) {
      if (asset.publishStatus !== 'BLOCKED') ownIds.set(asset.id, await this.assets.ownCopyOf(callerId, asset));
    }
    // Two images with the same file can become one, and a problem shows an image at most once.
    const attachments = new Map<number, (typeof rows)[number]>();
    for (const r of rows) {
      const assetId = ownIds.get(r.assetId);
      if (assetId !== undefined && !attachments.has(assetId)) attachments.set(assetId, { ...r, assetId });
    }
    // In the caller's own working problem nothing is foreign, so an image that is not linked yet stays as it is.
    const ownWorking = original.authorId === callerId && isWorkingRow(original);
    const dropped = new Set(rows.map((r) => r.assetId).filter((id) => !ownIds.has(id)));
    const keep = (id: number) => ownIds.has(id) || (ownWorking && !dropped.has(id));
    return {
      attachments: numbered([...attachments.values()]),
      inText: (text) => replaceImageIds(removeImages(text, keep), ownIds),
    };
  }
}
