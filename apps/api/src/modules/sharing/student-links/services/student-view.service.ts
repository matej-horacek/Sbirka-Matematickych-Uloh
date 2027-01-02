import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type SharedLink } from '@matematika/contracts';
import { ApiError } from '../../../../common/errors/api-error.js';
import { AssetsService, type AssetContent } from '../../../assets/services/assets.service.js';
import { WorksheetsService } from '../../../worksheets/services/worksheets.service.js';
import { linkStatus, normalizeLinkCode } from '../domain/link-rules.js';
import type { ShareLinkRow } from '../../../../database/mock-database.js';
import { STUDENT_LINKS_REPOSITORY, type StudentLinksRepository } from '../repositories/student-links.repository.js';
import { UnknownCodeLimiter } from './unknown-code-limiter.js';

/** Student side of student links: anonymous, read-only. */
@Injectable()
export class StudentViewService {
  constructor(
    @Inject(STUDENT_LINKS_REPOSITORY) private readonly repo: StudentLinksRepository,
    private readonly worksheets: WorksheetsService,
    private readonly assets: AssetsService,
    private readonly limiter: UnknownCodeLimiter,
  ) {}

  /**
   * GET /shared/{code}. 404 for a code that never existed (counted per address, 429 when over the limit),
   * 410 SHARE_EXPIRED for a revoked or expired link or a deleted worksheet, otherwise the live worksheet
   * without results.
   */
  async open(rawCode: string, address: string): Promise<SharedLink> {
    const link = await this.activeLink(rawCode, address);
    const worksheet = await this.worksheets.sharedView(
      link.worksheetId,
      (assetId) => `/api/v1/shared/${link.code}/assets/${assetId}/content`,
    );
    if (!worksheet) throw this.expired();

    return { code: link.code, expiresAt: link.expiresAt?.toISOString() ?? null, worksheet };
  }

  /**
   * GET /shared/{code}/assets/{assetId}/content. The link is checked like in open(), then the image: 404 unless
   * the worksheet shows it to students right now. So a link never opens the rest of the teacher's library.
   */
  async image(
    rawCode: string,
    assetId: number,
    address: string,
    ifNoneMatch: string | undefined,
  ): Promise<AssetContent> {
    const link = await this.activeLink(rawCode, address);
    const shown = await this.worksheets.showsImage(link.worksheetId, assetId, { withResults: false });
    if (shown === undefined) throw this.expired();
    if (!shown) throw ApiError.notFound();
    return this.assets.contentUnchecked(assetId, ifNoneMatch);
  }

  /** The link behind a code: 404 when unknown (counted), 429 over the limit, 410 when revoked or expired. */
  private async activeLink(rawCode: string, address: string): Promise<ShareLinkRow> {
    const wait = this.limiter.retryAfter(address);
    if (wait > 0) throw ApiError.tooManyRequests(wait);

    const code = normalizeLinkCode(rawCode);
    const link = code === null ? undefined : await this.repo.findByCode(code);
    if (!link) {
      this.limiter.recordUnknown(address);
      throw ApiError.notFound();
    }

    if (linkStatus(link, new Date()) !== 'ACTIVE') throw this.expired();
    return link;
  }

  private expired(): ApiError {
    return ApiError.gone(ErrorCode.SHARE_EXPIRED, 'This link has expired.');
  }
}
