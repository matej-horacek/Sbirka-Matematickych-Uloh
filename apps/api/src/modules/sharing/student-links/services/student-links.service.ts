import { Inject, Injectable } from '@nestjs/common';
import type { CurrentUserData } from '../../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../../common/errors/api-error.js';
import { decodeId } from '../../../../common/utils/ids.js';
import { expiryProblem, generateLinkCode } from '../domain/link-rules.js';
import type { CreateStudentLinkBody } from '../dto/create-student-link.body.js';
import type { ListStudentLinksQuery } from '../dto/list-student-links.query.js';
import { toStudentLink } from '../mappers/student-link.mapper.js';
import { STUDENT_LINKS_REPOSITORY, type StudentLinksRepository } from '../repositories/student-links.repository.js';
import type { StudentLink, StudentLinkPage } from '@matematika/contracts';

/** Owner side of student links: create, list, revoke. The anonymous viewer side is a separate service. */
@Injectable()
export class StudentLinksService {
  constructor(@Inject(STUDENT_LINKS_REPOSITORY) private readonly repo: StudentLinksRepository) {}

  /**
   * POST /student-links. Only the author of a live worksheet can create a link; anything else is
   * 404 (missing and foreign look the same). There is no PIN: the code is the only key.
   * Results stay hidden from students for now (show_results = false).
   */
  async create(user: CurrentUserData, body: CreateStudentLinkBody): Promise<StudentLink> {
    const now = new Date();
    const expiresAt = body.expiresAt === null ? null : new Date(body.expiresAt);
    const problem = expiryProblem(expiresAt, now);
    if (problem) throw ApiError.badRequest(problem);

    const worksheetId = decodeId(body.worksheetId);
    if (worksheetId === null || !(await this.repo.isWorksheetOwned(worksheetId, user.id))) throw ApiError.notFound();

    // 50 random bits: a clash with an existing code is not worth a retry loop (the UNIQUE index
    // would turn it into a 500, and the owner just tries again).
    const row = await this.repo.insert({
      code: generateLinkCode(),
      worksheetId,
      createdBy: user.id,
      showResults: false,
      label: body.label,
      expiresAt,
    });
    return toStudentLink(row, now);
  }

  /** GET /student-links: your own links, newest first. A filter on an unknown worksheet id simply matches nothing. */
  async list(user: CurrentUserData, q: ListStudentLinksQuery): Promise<StudentLinkPage> {
    const now = new Date();
    let worksheetId: number | undefined;
    if (q.worksheetId) {
      const decoded = decodeId(q.worksheetId);
      if (decoded === null) return { items: [], meta: { page: q.page, limit: q.limit, total: 0 } };
      worksheetId = decoded;
    }

    const { rows, total } = await this.repo.findMany(
      { createdBy: user.id, worksheetId, activeAt: q.status === 'ACTIVE' ? now : undefined },
      q.page,
      q.limit,
    );
    return { items: rows.map((r) => toStudentLink(r, now)), meta: { page: q.page, limit: q.limit, total } };
  }

  /** DELETE /student-links/{id}: sets revoked_at. Revoking again is harmless; someone else's link is 404. */
  async revoke(user: CurrentUserData, id: number): Promise<void> {
    const row = await this.repo.revoke(id, user.id, new Date());
    if (!row) throw ApiError.notFound();
  }
}
