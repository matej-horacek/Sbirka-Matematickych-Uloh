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
import { mayPublish } from '../domain/publish-rules.js';
import { sourceForPublicCopy } from '../domain/source-rules.js';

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
type ItemNode = { kind: 'publish'; node: ProblemNode } | { kind: 'public'; id: number };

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
  publishedAssets: Map<number, number>;
}

/**
 * Publication (D-54..D-63): publishing makes or updates a separate PUBLIC COPY of a working row and links the two;
 * the working row itself stays PRIVATE. A worksheet publishes its problems, a problem its set children and its
 * images (D-56). It applies at once, without review (D-60).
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
    @Inject(TRANSACTION_RUNNER) private readonly tx: TransactionRunner,
  ) {}

  // ---------- endpoints ----------

  async publishProblem(user: CurrentUserData, id: number, body: PublishRequest): Promise<ProblemDetail> {
    const run = this.startRun(user, body);
    const { problem, children } = await this.problems.findOwnWithChildren(user, id);
    if (problem.parentId !== null) {
      throw ApiError.conflict(ErrorCode.SET_CHILD_NOT_PUBLISHABLE, 'A set child is published together with its set.');
    }
    const node = await this.planProblem(run, problem, children);
    await this.tx.run(() => this.applyProblem(run, node, null));
    return this.problems.detailFor(user, id);
  }

  async publishWorksheet(user: CurrentUserData, id: number, body: PublishRequest): Promise<WorksheetDetail> {
    const run = this.startRun(user, body);
    const node = await this.planWorksheet(run, await this.worksheets.findOwnRow(user, id));
    await this.tx.run(() => this.applyWorksheet(run, node));
    return this.worksheets.detailFor(user, id);
  }

  async publishAsset(user: CurrentUserData, id: number, body: PublishRequest): Promise<Asset> {
    const run = this.startRun(user, body);
    const working = await this.assets.findOwnWorking(user, id);
    const node = await this.planAsset(working);
    // D-58: published on its own, an image needs a licence: its source's, the one its public copy already has (a
    // licence is chosen once), or the request's.
    const own = working.source?.licenseId ?? node.current?.source?.licenseId ?? null;
    const licenseId = await this.licenseFor(run, own, `The image "${working.name}"`);
    await this.tx.run(() => this.applyAsset(run, node, licenseId));
    return this.assets.detailFor(user, id);
  }

  /** D-62: the public copy (and a set's public children) become WITHDRAWN. Worksheets that contain it keep it. */
  async withdrawProblem(user: CurrentUserData, id: number): Promise<ProblemDetail> {
    const working = await this.problems.findOwnRow(user, id);
    if (working.parentId !== null) {
      throw ApiError.conflict(ErrorCode.IS_SET_CHILD, 'A set child is withdrawn together with its set.');
    }
    const current = await this.publicCopyToWithdraw('problem', working.id, (ids) => this.problems.rowsByIds(ids));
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
    if (current) await this.worksheets.setStatus(current.id, 'WITHDRAWN');
    return this.worksheets.detailFor(user, id);
  }

  /** The public image becomes WITHDRAWN; published problems that show it keep showing it. */
  async withdrawAsset(user: CurrentUserData, id: number): Promise<Asset> {
    const working = await this.assets.findOwnWorking(user, id);
    const current = await this.publicCopyToWithdraw('asset', working.id, (ids) => this.assets.rowsByIds(ids));
    if (current) await this.assets.setStatus(current.id, 'WITHDRAWN');
    return this.assets.detailFor(user, id);
  }

  // ---------- plan (reads and checks only) ----------

  /** The trust check comes first, so an unverified teacher learns that before anything about licences. */
  private startRun(user: CurrentUserData, body: PublishRequest): Run {
    if (!mayPublish(user.trust, user.role)) {
      throw ApiError.forbidden('Your account must be verified before publishing.', ErrorCode.TRUST_TOO_LOW);
    }
    return { user, body, licenses: new Map(), publishedAssets: new Map() };
  }

  private async planProblem(run: Run, working: ProblemRow, preloadedChildren?: ProblemRow[]): Promise<ProblemNode> {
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
      const link = links.get(p.id);
      const current = link && currents.get(link.publicId);
      this.assertNotBlocked(current, `"${p.name}"`);
      const licenseId = await this.licenseFor(run, p.source.licenseId, `"${p.name}"`);
      const own = attachments.filter((a) => a.problemId === p.id && assetRows.has(a.assetId));
      const nodes: ProblemNode['attachments'] = [];
      for (const row of own) nodes.push({ row, asset: await this.planAttachedAsset(run, assetRows.get(row.assetId)!) });
      return {
        working: p,
        licenseId,
        setLicense: p.source.licenseId === null,
        link,
        current,
        children: kids,
        attachments: nodes,
      };
    };

    const childNodes: ProblemNode[] = [];
    for (const c of children) childNodes.push(await nodeOf(c, []));
    return nodeOf(working, childNodes);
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
        items.push({ kind: 'publish', node: await this.planProblem(run, p) });
      } else if (p.publishStatus === 'PUBLISHED') {
        items.push({ kind: 'public', id: p.id }); // already a public copy: the public worksheet points at it as it is
      } else {
        throw ApiError.forbidden(`"${p.name}" is a withdrawn or blocked public problem. Remove it from the worksheet.`);
      }
    }
    return { working, licenseId, setLicense: working.licenseId === null, link, current, items };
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
  private async applyProblem(
    run: Run,
    node: ProblemNode,
    publicParentId: number | null,
  ): Promise<{ publicId: number; change: Change }> {
    const { working, current } = node;
    const source = { ...working.source, licenseId: node.licenseId };
    // Own objects for each row: the mock store keeps what it is given, so shared objects would be shared rows.
    if (node.setLicense) await this.problems.updateRow(working.id, { source: { ...source } });

    // The public copy as it is now, before any write (for the version decision).
    const before = current && (await this.snapshotOfPublicProblem(current));

    const fields = {
      name: working.name,
      assignment: working.assignment,
      result: working.result,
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

    // Images: the public problem shows the public copies of the images, at the same places.
    const attachments: AttachmentData[] = [];
    for (const { row, asset } of node.attachments) {
      attachments.push({
        assetId: await this.applyAsset(run, asset, node.licenseId),
        position: row.position,
        placement: row.placement,
        size: row.size,
      });
    }
    await this.problems.replaceAttachments(publicRow.id, attachments);

    const after: ProblemSnapshot = { ...this.problemContent(working), children: publicChildren, attachments };
    const change: Change = before ? problemChange(after, before, childChanged) : 'content';
    if (current && change === 'content') await this.problems.updateRow(current.id, { version: current.version + 1 });
    if (current && change === 'minor') {
      await this.problems.updateRow(current.id, { minorVersion: current.minorVersion + 1 });
    }
    // D-60: every publish that changes the public copy is an auto-approved revision with its content (D-37).
    if (change !== 'none') {
      await this.problems.insertRevision({
        problemId: publicRow.id,
        content: after,
        contentSchemaVersion: CONTENT_SCHEMA_VERSION,
        status: 'APPROVED',
        autoApproved: true,
        minor: change === 'minor',
      });
    }

    await this.stampLink('problem', node.link, working.id, publicRow.id);
    return { publicId: publicRow.id, change };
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

    const items: number[] = [];
    for (const item of node.items) {
      items.push(item.kind === 'public' ? item.id : (await this.applyProblem(run, item.node, null)).publicId);
    }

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
