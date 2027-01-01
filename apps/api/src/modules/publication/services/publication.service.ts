import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type Asset,
  type ProblemDetail,
  type PublishRequest,
  type WorksheetDetail,
} from '@matematika/contracts';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { decodeId } from '../../../common/utils/ids.js';
import type {
  AssetRow,
  AttachmentRow,
  LicenseRow,
  ProblemRow,
  PublicationRow,
  WorksheetRow,
} from '../../../database/mock-database.js';
import { TRANSACTION_RUNNER, type TransactionRunner } from '../../../database/transaction-runner.js';
import { AssetsService } from '../../assets/services/assets.service.js';
import { LicensesService } from '../../licenses/services/licenses.service.js';
import { ProblemsService } from '../../problems/services/problems.service.js';
import { imagesIn, replaceImageIds } from '../../problems/domain/problem-text.js';
import type { AttachmentData } from '../../problems/repositories/problems.repository.js';
import { isWorkingRow } from '../../publication-links/domain/working-row.js';
import { PublicationLinksService } from '../../publication-links/publication-links.service.js';
import { WorksheetsService } from '../../worksheets/services/worksheets.service.js';
import {
  problemChange,
  worksheetChange,
  type Change,
  type ProblemSnapshot,
  type WorksheetSnapshot,
} from '../domain/change-rules.js';
import { mayPublish, needsReview } from '../domain/publish-rules.js';
import { sourceForPublicCopy } from '../domain/source-rules.js';
import type { PublishTargetType } from '../repositories/publish-requests.repository.js';
import { PublishRequestsService } from './publish-requests.service.js';

/** Version of the revision snapshot's shape (ProblemSnapshot), stored with each revision. */
const CONTENT_SCHEMA_VERSION = 1;

// ---------- the plan: everything a publish will touch, read and checked before the first write ----------

/** An image to publish with a problem. `alreadyPublic` = the attachment already shows a public copy. */
interface AssetNode {
  working: AssetRow;
  alreadyPublic: boolean;
  link?: PublicationRow;
  current?: AssetRow;
}

interface ProblemNode {
  working: ProblemRow;
  /** The licence the public copy gets; `setLicense` = the working row has none and gets it too (it is chosen once). */
  licenseId: number;
  setLicense: boolean;
  link?: PublicationRow;
  current?: ProblemRow;
  children: ProblemNode[];
  attachments: { row: AttachmentRow; asset: AssetNode }[];
}

/** A worksheet item: a working problem published with it, or a problem that is already a public copy. */
type ItemNode =
  | {
      kind: 'publish';
      node: ProblemNode;
      /** The item is also a part of a set, and its public copy is in that set's public copy: it must stay there. */
      publicSetId: number | null;
    }
  | { kind: 'public'; id: number };

interface WorksheetNode {
  working: WorksheetRow;
  licenseId: number;
  setLicense: boolean;
  link?: PublicationRow;
  current?: WorksheetRow;
  items: ItemNode[];
}

/** Per request: the licence from the body (checked once) and what was already published in this run. */
interface Run {
  user: CurrentUserData;
  body: PublishRequest;
  requestLicense?: LicenseRow | null;
  licenses: Map<number, LicenseRow>;
  /** Every problem of this run by working id. One problem can be an item and a part of a set: it is planned once. */
  problemNodes: Map<number, ProblemNode>;
  /** What was already written in this run, by working id, so nothing gets a second public copy. */
  publishedProblems: Map<number, PublishedProblem>;
  publishedAssets: Map<number, number>;
  /** The admin who approved it; null = applied without review. */
  reviewerId: number | null;
}

interface PublishedProblem {
  publicId: number;
  change: Change;
}

/** A publish that passed every check but has written nothing yet. */
export interface PreparedPublish {
  name: string;
  /** Hash of everything the publish would make public. A reviewed request applies only while it is unchanged. */
  fingerprint: string;
  /** Call inside a transaction. */
  apply(reviewerId: number | null): Promise<void>;
}

/**
 * Publication (D-54..D-63): publishing makes or updates a separate PUBLIC COPY of a working row and links the two;
 * the working row itself stays PRIVATE. A worksheet publishes its problems, a problem its set children and its
 * images (D-56). Trusted teachers and admins publish at once; a verified teacher's publish becomes a request
 * that an admin approves (D-64, see ReviewService).
 *
 * Every publish has two phases. `plan…` reads the whole tree and makes every check (ownership, trust, BLOCKED
 * copies, licences), so a refusal writes nothing. `apply…` then writes it all in one transaction. The mock store
 * has no rollback, which is why every check is in the plan phase.
 *
 * Content modules are reached only through their facades (ProblemsService, WorksheetsService, AssetsService).
 */
@Injectable()
export class PublicationService {
  constructor(
    private readonly problems: ProblemsService,
    private readonly worksheets: WorksheetsService,
    private readonly assets: AssetsService,
    private readonly licenses: LicensesService,
    private readonly links: PublicationLinksService,
    private readonly requests: PublishRequestsService,
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
  ) {}

  // ---------- endpoints ----------

  async publishProblem(user: CurrentUserData, id: number, body: PublishRequest) {
    const accepted = await this.publishOrRequest(user, 'PROBLEM', id, body);
    return { accepted, problem: await this.problems.detailFor(user, id) };
  }

  async publishWorksheet(user: CurrentUserData, id: number, body: PublishRequest) {
    const accepted = await this.publishOrRequest(user, 'WORKSHEET', id, body);
    return { accepted, worksheet: await this.worksheets.detailFor(user, id) };
  }

  async publishAsset(user: CurrentUserData, id: number, body: PublishRequest) {
    const accepted = await this.publishOrRequest(user, 'ASSET', id, body);
    return { accepted, asset: await this.assets.detailFor(user, id) };
  }

  /** Publishes at once, or stores a request for review and returns true (HTTP 202, nothing public changes). */
  private async publishOrRequest(
    user: CurrentUserData,
    type: PublishTargetType,
    id: number,
    body: PublishRequest,
  ): Promise<boolean> {
    const prepared = await this.prepare(user, type, id, body);
    const review = needsReview(user.trust, user.role);
    await this.tx.run(async () => {
      // A new publish replaces a request that is still waiting, also when the author became trusted meanwhile.
      await this.requests.withdrawPending(type, id);
      if (!review) return prepared.apply(null);
      await this.requests.submit({
        requesterId: user.id,
        targetType: type,
        targetId: id,
        targetName: prepared.name,
        licenseId: body.licenseId ? decodeId(body.licenseId) : null,
        fingerprint: prepared.fingerprint,
      });
    });
    return review;
  }

  /** Every check of a publish by `user` (the author). Writes nothing. */
  async prepare(
    user: CurrentUserData,
    type: PublishTargetType,
    id: number,
    body: PublishRequest,
  ): Promise<PreparedPublish> {
    const run = this.startRun(user, body);
    if (type === 'PROBLEM') {
      const { problem, children } = await this.problems.findOwnWithChildren(user, id);
      if (problem.parentId !== null) {
        throw ApiError.conflict(ErrorCode.SET_CHILD_NOT_PUBLISHABLE, 'A set child is published together with its set.');
      }
      const node = await this.planProblem(run, problem, children);
      return this.prepared(run, problem.name, problemPrint(node), () => this.applyProblem(run, node, null));
    }
    if (type === 'WORKSHEET') {
      const node = await this.planWorksheet(run, await this.worksheets.findOwnRow(user, id));
      return this.prepared(run, node.working.name, worksheetPrint(node), () => this.applyWorksheet(run, node));
    }
    const working = await this.assets.findOwnWorking(user, id);
    const node = await this.planAsset(working);
    // D-58: published on its own, an image needs a licence: its source's, the one its public copy already has (a
    // licence is chosen once), or the request's.
    const own = working.source?.licenseId ?? node.current?.source?.licenseId ?? null;
    const licenseId = await this.licenseFor(run, own, `The image "${working.name}"`);
    return this.prepared(run, working.name, { ...assetPrint(node), licenseId }, () =>
      this.applyAsset(run, node, licenseId),
    );
  }

  private prepared(run: Run, name: string, print: object, apply: () => Promise<unknown>): PreparedPublish {
    return {
      name,
      fingerprint: createHash('sha256').update(JSON.stringify(print)).digest('hex'),
      apply: async (reviewerId) => {
        run.reviewerId = reviewerId;
        await apply();
      },
    };
  }

  /** D-62: the public copy (and a set's public children) become WITHDRAWN. Worksheets that contain it keep it. */
  async withdrawProblem(user: CurrentUserData, id: number): Promise<ProblemDetail> {
    const working = await this.problems.findOwnRow(user, id);
    if (working.parentId !== null) {
      throw ApiError.conflict(ErrorCode.IS_SET_CHILD, 'A set child is withdrawn together with its set.');
    }
    const current = await this.publicCopyToWithdraw('problem', working.id, (ids) => this.problems.rowsByIds(ids));
    await this.requests.withdrawPending('PROBLEM', working.id);
    if (current) {
      const children = await this.problems.childrenOf(current.id);
      await this.tx.run(() =>
        this.problems.setStatus(
          [current.id, ...children.filter((c) => c.publishStatus === 'PUBLISHED').map((c) => c.id)],
          'WITHDRAWN',
        ),
      );
    }
    return this.problems.detailFor(user, id);
  }

  /** D-62: only the worksheet; its problems stay published. */
  async withdrawWorksheet(user: CurrentUserData, id: number): Promise<WorksheetDetail> {
    const working = await this.worksheets.findOwnRow(user, id);
    const current = await this.publicCopyToWithdraw('worksheet', working.id, async ([publicId]) => {
      const row = await this.worksheets.rowById(publicId);
      return new Map(row ? [[publicId, row]] : []);
    });
    await this.requests.withdrawPending('WORKSHEET', working.id);
    if (current) await this.worksheets.setStatus(current.id, 'WITHDRAWN');
    return this.worksheets.detailFor(user, id);
  }

  /** The public image becomes WITHDRAWN; published problems that show it keep showing it. */
  async withdrawAsset(user: CurrentUserData, id: number): Promise<Asset> {
    const working = await this.assets.findOwnWorking(user, id);
    const current = await this.publicCopyToWithdraw('asset', working.id, (ids) => this.assets.rowsByIds(ids));
    await this.requests.withdrawPending('ASSET', working.id);
    if (current) await this.assets.setStatus(current.id, 'WITHDRAWN');
    return this.assets.detailFor(user, id);
  }

  // ---------- plan (reads and checks only) ----------

  /** The trust check comes first, so an unverified teacher learns that before anything about licences. */
  private startRun(user: CurrentUserData, body: PublishRequest): Run {
    if (!mayPublish(user.trust, user.role)) {
      throw ApiError.forbidden('Your account must be verified before publishing.', ErrorCode.TRUST_TOO_LOW);
    }
    return {
      user,
      body,
      licenses: new Map(),
      problemNodes: new Map(),
      publishedProblems: new Map(),
      publishedAssets: new Map(),
      reviewerId: null,
    };
  }

  private async planProblem(run: Run, working: ProblemRow, preloadedChildren?: ProblemRow[]): Promise<ProblemNode> {
    const planned = run.problemNodes.get(working.id);
    if (planned) return planned;
    const children = preloadedChildren ?? (await this.problems.childrenOf(working.id));
    const all = [working, ...children];
    const links = await this.links.findManyByWorkingIds(
      'problem',
      all.map((p) => p.id),
    );
    const currents = await this.problems.rowsByIds([...links.values()].map((l) => l.publicId));
    const attachments = await this.problems.attachmentsOf(all.map((p) => p.id));
    const assetRows = await this.assets.rowsByIds(attachments.map((a) => a.assetId));

    const nodeOf = async (p: ProblemRow, kids: ProblemNode[]): Promise<ProblemNode> => {
      const known = run.problemNodes.get(p.id);
      if (known) return known;
      const link = links.get(p.id);
      const current = link && currents.get(link.publicId);
      this.assertNotBlocked(current, `"${p.name}"`);
      const licenseId = await this.licenseFor(run, p.source.licenseId, `"${p.name}"`);
      const own = attachments.filter((a) => a.problemId === p.id && assetRows.has(a.assetId));
      this.assertImagesLinked(p, new Set(own.map((a) => a.assetId)));
      const nodes: ProblemNode['attachments'] = [];
      for (const row of own) nodes.push({ row, asset: await this.planAttachedAsset(run, assetRows.get(row.assetId)!) });
      const node: ProblemNode = {
        working: p,
        licenseId,
        setLicense: p.source.licenseId === null,
        link,
        current,
        children: kids,
        attachments: nodes,
      };
      run.problemNodes.set(p.id, node);
      return node;
    };

    const childNodes: ProblemNode[] = [];
    for (const c of children) childNodes.push(await nodeOf(c, []));
    return nodeOf(working, childNodes);
  }

  /** Every image in the text must be linked (a save does that) and not deleted: otherwise others would see it broken. */
  private assertImagesLinked(p: ProblemRow, linked: Set<number>): void {
    for (const image of [...imagesIn(p.assignment), ...imagesIn(p.result ?? '')]) {
      if (image.kind === 'library' && linked.has(image.id)) continue;
      throw ApiError.conflict(
        ErrorCode.IMAGE_NOT_AVAILABLE,
        `An image in the text of "${p.name}" is missing. Replace or remove it, and save the problem.`,
      );
    }
  }

  /** An attached image: the author's working image is published with the problem; a public one is used as it is. */
  private async planAttachedAsset(run: Run, row: AssetRow): Promise<AssetNode> {
    if (row.uploadedBy !== run.user.id || !isWorkingRow(row)) {
      if (row.publishStatus !== 'PUBLISHED') {
        throw ApiError.forbidden(`The image "${row.name}" is not available for publication.`);
      }
      return { working: row, alreadyPublic: true };
    }
    if (row.source?.licenseId != null) await this.checkLicense(run, row.source.licenseId, `The image "${row.name}"`);
    return this.planAsset(row);
  }

  private async planAsset(working: AssetRow): Promise<AssetNode> {
    const link = await this.links.findByWorkingId('asset', working.id);
    const current = link && (await this.assets.rowsByIds([link.publicId])).get(link.publicId);
    this.assertNotBlocked(current, `The image "${working.name}"`);
    return { working, alreadyPublic: false, link, current };
  }

  private async planWorksheet(run: Run, working: WorksheetRow): Promise<WorksheetNode> {
    const link = await this.links.findByWorkingId('worksheet', working.id);
    const current = link && (await this.worksheets.rowById(link.publicId));
    this.assertNotBlocked(current, `"${working.name}"`);
    const licenseId = await this.licenseFor(run, working.licenseId, `"${working.name}"`);

    const itemIds = await this.worksheets.itemIds(working.id);
    const rows = await this.problems.rowsByIds(itemIds);
    const items: ItemNode[] = [];
    for (const pid of itemIds) {
      const p = rows.get(pid)!;
      if (p.authorId === run.user.id && isWorkingRow(p)) {
        const node = await this.planProblem(run, p);
        items.push({ kind: 'publish', node, publicSetId: await this.publicSetOf(node) });
      } else if (p.publishStatus === 'PUBLISHED') {
        items.push({ kind: 'public', id: p.id }); // already a public copy: the public worksheet points at it as it is
      } else {
        throw ApiError.forbidden(`"${p.name}" is a withdrawn or blocked public problem. Remove it from the worksheet.`);
      }
    }
    return { working, licenseId, setLicense: working.licenseId === null, link, current, items };
  }

  /** The public copy of the problem's set, when the problem's own public copy is a part of it. */
  private async publicSetOf({ working, current }: ProblemNode): Promise<number | null> {
    if (working.parentId === null || !current) return null;
    const set = await this.links.findByWorkingId('problem', working.parentId);
    return set && current.parentId === set.publicId ? set.publicId : null;
  }

  /** D-57: a BLOCKED public copy anywhere in the tree refuses the whole publish. */
  private assertNotBlocked(current: { publishStatus: string } | undefined, what: string): void {
    if (current?.publishStatus === 'BLOCKED') throw ApiError.forbidden(`${what} is blocked by moderation.`);
  }

  /** The licence a node publishes with: its own (which must allow publication), else the request's. */
  private async licenseFor(run: Run, own: number | null, what: string): Promise<number> {
    if (own !== null) {
      await this.checkLicense(run, own, what);
      return own;
    }
    return (await this.requestLicense(run, what)).id;
  }

  private async checkLicense(run: Run, licenseId: number, what: string): Promise<void> {
    if (!run.licenses.has(licenseId)) {
      for (const [id, row] of await this.licenses.rowsByIds([licenseId])) run.licenses.set(id, row);
    }
    if (!run.licenses.get(licenseId)?.allowsPublication) {
      throw ApiError.conflict(ErrorCode.LICENSE_REQUIRED, `${what} has a licence that does not allow publication.`);
    }
  }

  /** `licenseId` from the body, needed because `what` has no licence yet. Read and checked once per request. */
  private async requestLicense(run: Run, what: string): Promise<LicenseRow> {
    if (run.requestLicense === undefined) {
      const id = run.body.licenseId ? decodeId(run.body.licenseId) : null;
      run.requestLicense = id === null ? null : ((await this.licenses.findById(id)) ?? null);
    }
    const license = run.requestLicense;
    if (!license) {
      throw ApiError.conflict(
        ErrorCode.LICENSE_REQUIRED,
        `${what} has no licence yet. Choose one (licenseId) to publish.`,
      );
    }
    if (!license.allowsPublication) {
      throw ApiError.conflict(ErrorCode.LICENSE_REQUIRED, 'This licence does not allow publication.');
    }
    return license;
  }

  /** Withdraw: the public copy to set WITHDRAWN, or undefined when it already is (200, no change). */
  private async publicCopyToWithdraw<T extends { id: number; publishStatus: string }>(
    kind: 'problem' | 'worksheet' | 'asset',
    workingId: number,
    load: (ids: number[]) => Promise<Map<number, T>>,
  ): Promise<T | undefined> {
    const link = await this.links.findByWorkingId(kind, workingId);
    const current = link && (await load([link.publicId])).get(link.publicId);
    if (!current) throw ApiError.conflict(ErrorCode.NOT_PUBLISHED, 'This was never published.');
    this.assertNotBlocked(current, 'The public copy');
    return current.publishStatus === 'WITHDRAWN' ? undefined : current;
  }

  // ---------- apply (writes; runs inside one transaction) ----------

  /**
   * Makes or updates the public copy of `node` (and of its children and images). `publicParentId` places a set
   * child under its set's public copy. Returns the public id and what changed (a set reports a child's change).
   */
  private async applyProblem(run: Run, node: ProblemNode, publicParentId: number | null): Promise<PublishedProblem> {
    const { working, current } = node;
    const done = run.publishedProblems.get(working.id);
    if (done) return done;
    const source = { ...working.source, licenseId: node.licenseId };
    // Own objects for each row: the mock store keeps what it is given, so shared objects would be shared rows.
    if (node.setLicense) await this.problems.updateRow(working.id, { source: { ...source } });

    // The public copy as it is now, before any write (for the version decision).
    const before = current && (await this.snapshotOfPublicProblem(current));

    // Images: the public problem shows the public copies of the images, at the same places and in the text.
    const attachments: AttachmentData[] = [];
    const publicIds = new Map<number, number>();
    for (const { row, asset } of node.attachments) {
      const assetId = await this.applyAsset(run, asset, node.licenseId);
      publicIds.set(row.assetId, assetId);
      attachments.push({
        assetId,
        position: row.position,
        placement: row.placement,
        size: row.size,
      });
    }
    const text = {
      assignment: replaceImageIds(working.assignment, publicIds),
      result: working.result === null ? null : replaceImageIds(working.result, publicIds),
    };

    const fields = {
      name: working.name,
      ...text,
      languageCode: working.languageCode,
      difficulty: working.difficulty,
      tagIds: working.tagIds,
      chapterIds: working.chapterIds,
      originalProblemId: working.originalProblemId,
      originalProblemVersion: working.originalProblemVersion,
      source,
      publishStatus: 'PUBLISHED' as const,
    };
    // parentId always follows the working row: a problem that left its set is published standalone.
    const publicRow = current
      ? await this.problems.updateRow(current.id, { ...fields, parentId: publicParentId })
      : await this.problems.insertRow({
          ...fields,
          authorId: working.authorId,
          version: 1,
          minorVersion: 0,
          lockVersion: 1,
          parentId: publicParentId,
          position: publicParentId === null ? null : working.position,
        });

    // Children: each gets its own public copy, in the working order. Public children that are no longer in the
    // working set leave the public set and are withdrawn (D-25: rows other people's copies point at survive).
    let childChanged = false;
    const publicChildren: number[] = [];
    for (const child of node.children) {
      const r = await this.applyProblem(run, child, publicRow.id);
      publicChildren.push(r.publicId);
      childChanged ||= r.change === 'content';
    }
    for (const gone of before?.children.filter((id) => !publicChildren.includes(id)) ?? []) {
      await this.problems.updateRow(gone, { parentId: null, publishStatus: 'WITHDRAWN' });
    }
    if (publicChildren.length) await this.problems.renumberChildren(publicRow.id, publicChildren);

    await this.problems.replaceAttachments(publicRow.id, attachments);

    const after: ProblemSnapshot = {
      ...this.problemContent(working),
      ...text,
      children: publicChildren,
      attachments,
    };
    const change: Change = before ? problemChange(after, before, childChanged) : 'content';
    if (current && change === 'content') await this.problems.updateRow(current.id, { version: current.version + 1 });
    if (current && change === 'minor') {
      await this.problems.updateRow(current.id, { minorVersion: current.minorVersion + 1 });
    }
    // Every publish that changes the public copy is an approved revision with its content (D-37).
    if (change !== 'none') {
      await this.problems.insertRevision({
        problemId: publicRow.id,
        content: after,
        contentSchemaVersion: CONTENT_SCHEMA_VERSION,
        status: 'APPROVED',
        autoApproved: run.reviewerId === null,
        reviewedBy: run.reviewerId,
        minor: change === 'minor',
      });
    }

    await this.stampLink('problem', node.link, working.id, publicRow.id);
    const published: PublishedProblem = { publicId: publicRow.id, change };
    run.publishedProblems.set(working.id, published);
    return published;
  }

  /**
   * A part of a set that is published as a worksheet item, without its set: it stays in the public set, so a
   * content change is a change of that set too (version + 1, as when a set is published with a changed child).
   */
  private async applyPartOfSet(run: Run, node: ProblemNode, publicSetId: number): Promise<void> {
    if (run.publishedProblems.has(node.working.id)) return; // its set is in this worksheet too and brought it along
    const { change } = await this.applyProblem(run, node, publicSetId);
    const set = change === 'content' && (await this.problems.rowsByIds([publicSetId])).get(publicSetId);
    if (!set) return;
    await this.problems.updateRow(set.id, { version: set.version + 1 });
    await this.problems.insertRevision({
      problemId: set.id,
      content: await this.snapshotOfPublicProblem(set),
      contentSchemaVersion: CONTENT_SCHEMA_VERSION,
      status: 'APPROVED',
      autoApproved: run.reviewerId === null,
      reviewedBy: run.reviewerId,
      minor: false,
    });
  }

  /** The public image's id. Published once per request even when several problems show it. */
  private async applyAsset(run: Run, node: AssetNode, fallbackLicenseId: number | null): Promise<number> {
    const { working, current } = node;
    if (node.alreadyPublic) return working.id;
    const done = run.publishedAssets.get(working.id);
    if (done !== undefined) return done;

    let publicId: number;
    if (current) {
      // A stored file never changes (D-58): only the name and the status can.
      if (current.name !== working.name || current.publishStatus !== 'PUBLISHED') {
        await this.assets.updateRow(current.id, { name: working.name, publishStatus: 'PUBLISHED' });
      }
      publicId = current.id;
    } else {
      publicId = (
        await this.assets.insertCopy({
          // The same stored file (D-58): a public copy never uploads it again.
          storageKey: working.storageKey,
          name: working.name,
          mimeType: working.mimeType,
          sizeBytes: working.sizeBytes,
          sha256: working.sha256,
          status: working.status,
          uploadedBy: working.uploadedBy,
          publishStatus: 'PUBLISHED',
          source: sourceForPublicCopy(working.source, fallbackLicenseId),
          deletedAt: null,
        })
      ).id;
    }
    await this.stampLink('asset', node.link, working.id, publicId);
    run.publishedAssets.set(working.id, publicId);
    return publicId;
  }

  private async applyWorksheet(run: Run, node: WorksheetNode): Promise<void> {
    const { working, current } = node;
    if (node.setLicense) await this.worksheets.updateRow(working.id, { licenseId: node.licenseId });

    // Sets and standalone problems first: a part of a set that is an item too is then already published in its set,
    // whatever the order on the worksheet.
    const own = node.items.filter((i) => i.kind === 'publish');
    for (const i of own) if (i.node.working.parentId === null) await this.applyProblem(run, i.node, null);
    for (const i of own) {
      if (i.node.working.parentId === null) continue;
      if (i.publicSetId === null) await this.applyProblem(run, i.node, null);
      else await this.applyPartOfSet(run, i.node, i.publicSetId);
    }
    // Back in the worksheet's order. A Set, because a worksheet holds a problem at most once.
    const items = [
      ...new Set(
        node.items.map((i) => (i.kind === 'public' ? i.id : run.publishedProblems.get(i.node.working.id)!.publicId)),
      ),
    ];

    const after: WorksheetSnapshot = { ...this.worksheetContent(working), items };
    const fields = {
      name: working.name,
      languageCode: working.languageCode,
      difficulty: working.difficulty,
      citationDisplay: working.citationDisplay,
      tagIds: working.tagIds,
      chapterIds: working.chapterIds,
      licenseId: node.licenseId,
      originalWorksheetId: working.originalWorksheetId,
      originalWorksheetVersion: working.originalWorksheetVersion,
      publishStatus: 'PUBLISHED' as const,
    };

    let publicId: number;
    if (current) {
      const before: WorksheetSnapshot = {
        ...this.worksheetContent(current),
        items: await this.worksheets.itemIds(current.id),
      };
      const change = worksheetChange(after, before);
      await this.worksheets.updateRow(current.id, {
        ...fields,
        ...(change === 'content' && { version: current.version + 1 }),
      });
      if (!sameItems(before.items, items)) await this.worksheets.replaceItems(current.id, items);
      publicId = current.id;
    } else {
      const created = await this.worksheets.insertRow({
        ...fields,
        authorId: working.authorId,
        version: 1,
        lockVersion: 1,
      });
      await this.worksheets.replaceItems(created.id, items);
      publicId = created.id;
    }
    await this.stampLink('worksheet', node.link, working.id, publicId);
  }

  /** First publish links the working row to its new public copy; every later one stamps the link (isUpToDate). */
  private async stampLink(
    kind: 'problem' | 'worksheet' | 'asset',
    link: PublicationRow | undefined,
    workingId: number,
    publicId: number,
  ): Promise<void> {
    if (link) await this.links.markRepublished(kind, workingId);
    else await this.links.recordFirstPublish(kind, workingId, publicId);
  }

  // ---------- snapshots ----------

  private problemContent(p: ProblemRow): Omit<ProblemSnapshot, 'children' | 'attachments'> {
    return {
      name: p.name,
      assignment: p.assignment,
      result: p.result,
      languageCode: p.languageCode,
      difficulty: p.difficulty,
      tagIds: p.tagIds,
      chapterIds: p.chapterIds,
    };
  }

  private async snapshotOfPublicProblem(p: ProblemRow): Promise<ProblemSnapshot> {
    const children = await this.problems.childrenOf(p.id);
    const attachments = await this.problems.attachmentsOf([p.id]);
    return {
      ...this.problemContent(p),
      children: children.map((c) => c.id),
      attachments: attachments.map((a) => ({
        assetId: a.assetId,
        position: a.position,
        placement: a.placement,
        size: a.size,
      })),
    };
  }

  private worksheetContent(w: WorksheetRow): Omit<WorksheetSnapshot, 'items'> {
    return {
      name: w.name,
      languageCode: w.languageCode,
      difficulty: w.difficulty,
      citationDisplay: w.citationDisplay,
      tagIds: w.tagIds,
      chapterIds: w.chapterIds,
    };
  }
}

function sameItems(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

// ---------- fingerprints: what a reviewer approves ----------

const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);

function assetPrint({ working }: AssetNode) {
  return { asset: working.id, name: working.name, source: working.source };
}

function problemPrint(node: ProblemNode): object {
  const p = node.working;
  return {
    problem: p.id,
    name: p.name,
    assignment: p.assignment,
    result: p.result,
    language: p.languageCode,
    difficulty: p.difficulty,
    tags: sorted(p.tagIds),
    chapters: sorted(p.chapterIds),
    source: { ...p.source, licenseId: node.licenseId },
    attachments: node.attachments.map(({ row, asset }) => [row.position, row.placement, row.size, assetPrint(asset)]),
    children: node.children.map(problemPrint),
  };
}

function worksheetPrint(node: WorksheetNode): object {
  const w = node.working;
  return {
    worksheet: w.id,
    name: w.name,
    language: w.languageCode,
    difficulty: w.difficulty,
    citationDisplay: w.citationDisplay,
    tags: sorted(w.tagIds),
    chapters: sorted(w.chapterIds),
    licenseId: node.licenseId,
    items: node.items.map((i) => (i.kind === 'public' ? { public: i.id } : problemPrint(i.node))),
  };
}
