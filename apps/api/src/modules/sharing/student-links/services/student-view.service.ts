import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type SharedLink } from '@matematika/contracts';
import { ApiError } from '../../../../common/errors/api-error.js';
import { WorksheetsService } from '../../../worksheets/services/worksheets.service.js';
import { linkStatus, normalizeLinkCode } from '../domain/link-rules.js';
import { STUDENT_LINKS_REPOSITORY, type StudentLinksRepository } from '../repositories/student-links.repository.js';
import { UnknownCodeLimiter } from './unknown-code-limiter.js';

/** Student side of student links: anonymous, read-only. */
@Injectable()
export class StudentViewService {
  constructor(
    @Inject(STUDENT_LINKS_REPOSITORY) private readonly repo: StudentLinksRepository,
    private readonly worksheets: WorksheetsService,
    private readonly limiter: UnknownCodeLimiter,
  ) {}

  /**
   * GET /shared/{code}. 404 for a code that never existed (counted per address, 429 when over the limit),
   * 410 SHARE_EXPIRED for a revoked or expired link or a deleted worksheet, otherwise the live worksheet
   * without results.
   */
  async open(rawCode: string, address: string): Promise<SharedLink> {
    const wait = this.limiter.retryAfter(address);
    if (wait > 0) throw ApiError.tooManyRequests(wait);

    const code = normalizeLinkCode(rawCode);
    const link = code === null ? undefined : await this.repo.findByCode(code);
    if (!link) {
      this.limiter.recordUnknown(address);
      throw ApiError.notFound();
    }

    if (linkStatus(link, new Date()) !== 'ACTIVE') throw this.expired();
    const worksheet = await this.worksheets.sharedView(link.worksheetId);
    if (!worksheet) throw this.expired();

    return { code: link.code, expiresAt: link.expiresAt?.toISOString() ?? null, worksheet };
  }

  private expired(): ApiError {
    return ApiError.gone(ErrorCode.SHARE_EXPIRED, 'This link has expired.');
  }
}
