import { Injectable } from '@nestjs/common';
import { seed } from './mock-seed.js';
import {
  asset_status,
  audit_target_type,
  attachment_placement,
  moderation_action,
  worksheet_citation_display,
} from '../generated/prisma/enums.js';

// In-memory stand-in for PrismaService (Phase B replaces it with PrismaService
// and real migrations). Rows are shaped like Prisma models: camelCase fields,
// integer ids, relations as id lists. Repositories are the only code that reads it.

export type TrustLevel = 'REGISTERED' | 'VERIFIED' | 'TRUSTED';
export type Role = 'TEACHER' | 'ADMIN';
export type PublishStatus = 'PRIVATE' | 'REVIEWING' | 'PUBLISHED' | 'WITHDRAWN' | 'BLOCKED';
export type OriginType = 'OWN' | 'LICENSED_USE' | 'FREE_USE';

/** user_role of the database; `role` + `trust` below are derived from it. */
export type UserRole = 'SUPERADMIN' | 'ADMIN' | 'TRUSTED_TEACHER' | 'VERIFIED_TEACHER' | 'REGISTERED_TEACHER';

export interface UserRow {
  id: number;
  username: string;
  email: string;
  /** argon2 hash. Never leaves the auth module. */
  passwordHash: string;
  /** COALESCE(display_name, username) (D-05). */
  displayName: string;
  /** Raw database role (what `CurrentUser.role` returns). */
  dbRole: UserRole;
  status: 'ACTIVE' | 'BLOCKED';
  role: Role;
  trust: TrustLevel;
}

/** refresh_token: opaque token stored only as a SHA-256 hash. */
export interface RefreshTokenRow {
  id: number;
  userId: number;
  tokenHash: string;
  /** All tokens of one login chain; reuse of a rotated token revokes the family. */
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface LicenseRow {
  id: number;
  name: string;
  description: string | null;
  url: string | null;
  requiresAttribution: boolean;
  allowsModification: boolean;
  requiresShareAlike: boolean;
  allowsPublication: boolean;
}

export interface TagRow {
  id: number;
  name: string;
  isGlobal: boolean;
  ownerId: number | null;
}

export interface ChapterRow {
  id: number;
  name: string;
  isGlobal: boolean;
  ownerId: number | null;
  parentId: number | null;
}

/** content_source, 1:1 with a problem (each copy gets its own). */
export interface ContentSourceRow {
  originType: OriginType;
  sourceCitationText: string | null;
  licenseId: number | null;
  licenseNote: string | null;
  citationAudience: 'PUBLIC' | 'TEACHER_ONLY';
  showInWeb: boolean;
  showInPdf: boolean;
}

export interface ProblemRow {
  id: number;
  name: string;
  assignment: string;
  result: string | null;
  /** language_id in the real DB; the mock stores the code directly. */
  languageCode: string | null;
  difficulty: number | null;
  authorId: number;
  publishStatus: PublishStatus;
  version: number;
  /** D-15: raised instead of `version` when only tags or chapters changed (no update for copy holders). */
  minorVersion: number;
  lockVersion: number;
  /** problem_part in the real DB; the mock keeps parent + position on the row. */
  parentId: number | null;
  position: string | null;
  originalProblemId: number | null;
  originalProblemVersion: number | null;
  source: ContentSourceRow;
  tagIds: number[];
  chapterIds: number[];
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface WorksheetRow {
  id: number;
  name: string;
  languageCode: string | null;
  difficulty: number | null;
  authorId: number;
  publishStatus: PublishStatus;
  citationDisplay: worksheet_citation_display; // 'INLINE' | 'HIDDEN' | 'SUMMARY_AT_END'
  /** The worksheet's own licence (D-59); null until it is published. */
  licenseId: number | null;
  version: number;
  lockVersion: number;
  originalWorksheetId: number | null;
  originalWorksheetVersion: number | null;
  tagIds: number[];
  chapterIds: number[];
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

/**
 * worksheet_problem: one problem in a worksheet. The (worksheetId, problemId) pair is the key, and
 * `position` orders the items (positionAt, renumbered on every save like set children).
 */
export interface WorksheetProblemRow {
  worksheetId: number;
  problemId: number;
  position: string;
}

/** asset: one uploaded image. The file lives on the storage disk under `storageKey`. */
export interface AssetRow {
  id: number;
  storageKey: string;
  /** Name in the uploader's library (1–200 chars, trimmed). Defaults to the uploaded file's name. */
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  sizeBytes: number;
  sha256: string;
  status: asset_status;
  /** Working rows are PRIVATE; public copies PUBLISHED / WITHDRAWN / BLOCKED (D-55, D-58). */
  publishStatus: PublishStatus;
  uploadedBy: number;
  /** content_source of the asset (optional in the DB: asset.source_id is nullable). */
  source: ContentSourceRow | null;
  createdAt: Date;
  deletedAt: Date | null;
}

/**
 * problem_publication / worksheet_publication / asset_publication (D-54): links a working row to its
 * public copy. One row per published working row, created at the first publish and never deleted.
 */
export interface PublicationRow {
  privateId: number;
  publicId: number;
  /** First publish. */
  publishedAt: Date;
  /** Last re-publish. */
  updatedAt: Date;
}

/** attachment: an asset shown with a problem. (problemId, assetId) is the key; `position` orders them. */
export interface AttachmentRow {
  problemId: number;
  assetId: number;
  position: string;
  /** BELOW = attached by the teacher, shown below the problem; INLINE = in the text, linked on every save (D-71). */
  placement: attachment_placement;
}

/**
 * problem_revision: the history of a problem's public copy. Every publish that changes the public copy writes one
 * APPROVED revision with a snapshot of the content (D-37): auto-approved, or approved by an admin (D-64).
 */
export interface ProblemRevisionRow {
  id: number;
  problemId: number;
  content: unknown;
  contentSchemaVersion: number;
  status: 'REVIEWING' | 'APPROVED' | 'REJECTED';
  autoApproved: boolean;
  /** The admin who approved it; null when auto-approved (a CHECK in the DB). */
  reviewedBy: number | null;
  minor: boolean;
  createdAt: Date;
}

/** publish_request: a publish that waits for an admin (D-64). `targetId` is the working row. */
export interface PublishRequestRow {
  id: number;
  requesterId: number;
  targetType: 'PROBLEM' | 'WORKSHEET' | 'ASSET';
  targetId: number;
  targetName: string;
  licenseId: number | null;
  fingerprint: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
  reason: string | null;
  resolvedBy: number | null;
  createdAt: Date;
  resolvedAt: Date | null;
}

/** moderation_log: what an admin did, to what and why. Rows are only ever added. */
export interface ModerationLogRow {
  id: number;
  actorId: number;
  /** The role at that time. */
  actorRole: UserRole;
  action: moderation_action;
  targetType: audit_target_type;
  targetId: number;
  reason: string | null;
  snapshot: unknown;
  createdAt: Date;
}

/** share_link: an anonymous student link to one worksheet. */
export interface ShareLinkRow {
  id: number;
  code: string;
  worksheetId: number;
  createdBy: number;
  /** Always false for now (results are hidden from students); not in the API yet. */
  showResults: boolean;
  label: string | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

/** teacher_share: one item shared with named teachers (exactly one target id is set). */
export interface TeacherShareRow {
  id: number;
  ownerId: number;
  worksheetId: number | null;
  problemId: number | null;
  assetId: number | null;
  createdAt: Date;
}

/** share_recipient: a teacher who can view (and copy) a teacher_share's item. */
export interface ShareRecipientRow {
  shareId: number;
  userId: number;
  createdAt: Date;
}

@Injectable()
export class MockDatabase {
  users: UserRow[] = [];
  licenses: LicenseRow[] = [];
  tags: TagRow[] = [];
  chapters: ChapterRow[] = [];
  problems: ProblemRow[] = [];
  worksheets: WorksheetRow[] = [];
  assets: AssetRow[] = [];
  refreshTokens: RefreshTokenRow[] = [];
  worksheetProblems: WorksheetProblemRow[] = [];
  attachments: AttachmentRow[] = [];
  problemPublications: PublicationRow[] = [];
  worksheetPublications: PublicationRow[] = [];
  assetPublications: PublicationRow[] = [];
  shareLinks: ShareLinkRow[] = [];
  teacherShares: TeacherShareRow[] = [];
  shareRecipients: ShareRecipientRow[] = [];
  problemRevisions: ProblemRevisionRow[] = [];
  publishRequests: PublishRequestRow[] = [];
  moderationLog: ModerationLogRow[] = [];
  private nextTagId = 1;
  private nextChapterId = 1;
  private nextProblemId = 1;
  private nextWorksheetId = 1;
  private nextUserId = 1;
  private nextRefreshTokenId = 1;
  private nextAssetId = 1;
  private nextShareLinkId = 1;
  private nextTeacherShareId = 1;
  private nextProblemRevisionId = 1;
  private nextPublishRequestId = 1;
  private nextModerationLogId = 1;

  constructor() {
    const data = seed();
    this.users = data.users;
    this.licenses = data.licenses;
    this.tags = data.tags;
    this.chapters = data.chapters;
    this.problems = data.problems;
    this.worksheets = data.worksheets;
    this.worksheetProblems = data.worksheetProblems;
    this.problemPublications = data.problemPublications;
    this.nextTagId = Math.max(0, ...this.tags.map((t) => t.id)) + 1;
    this.nextChapterId = Math.max(0, ...this.chapters.map((c) => c.id)) + 1;
    this.nextProblemId = Math.max(0, ...this.problems.map((p) => p.id)) + 1;
    this.nextWorksheetId = Math.max(0, ...this.worksheets.map((w) => w.id)) + 1;
    this.nextUserId = Math.max(0, ...this.users.map((u) => u.id)) + 1;
    this.sortAllRelations();
  }

  /** After a tag or chapter is renamed, its place in every list may change. */
  sortAllRelations(): void {
    for (const p of this.problems) this.sortRelations(p);
    for (const w of this.worksheets) this.sortRelations(w);
  }

  /**
   * D-04: a problem's or worksheet's tags and chapters are ordered by name (there is no position column, so the Prisma
   * repository cannot return any other order). The mock keeps the same order so both behave alike.
   */
  sortRelations<T extends { tagIds: number[]; chapterIds: number[] }>(row: T): T {
    const byName = (items: { id: number; name: string }[]) => (a: number, b: number) =>
      (items.find((i) => i.id === a)?.name ?? '').localeCompare(items.find((i) => i.id === b)?.name ?? '', 'cs');
    row.tagIds = [...row.tagIds].sort(byName(this.tags));
    row.chapterIds = [...row.chapterIds].sort(byName(this.chapters));
    return row;
  }

  isActiveUser(id: number): boolean {
    return this.users.find((u) => u.id === id)?.status === 'ACTIVE';
  }

  newUserId(): number {
    return this.nextUserId++;
  }

  newRefreshTokenId(): number {
    return this.nextRefreshTokenId++;
  }

  newTagId(): number {
    return this.nextTagId++;
  }

  newChapterId(): number {
    return this.nextChapterId++;
  }

  newProblemId(): number {
    return this.nextProblemId++;
  }

  newWorksheetId(): number {
    return this.nextWorksheetId++;
  }

  newAssetId(): number {
    return this.nextAssetId++;
  }

  newShareLinkId(): number {
    return this.nextShareLinkId++;
  }

  newTeacherShareId(): number {
    return this.nextTeacherShareId++;
  }

  newProblemRevisionId(): number {
    return this.nextProblemRevisionId++;
  }

  newPublishRequestId(): number {
    return this.nextPublishRequestId++;
  }

  newModerationLogId(): number {
    return this.nextModerationLogId++;
  }
}
