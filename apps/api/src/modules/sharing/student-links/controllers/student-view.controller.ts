import { Controller, Get, Headers, Param, Req, Res, type StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { SharedLink } from '@matematika/contracts';
import { Public } from '../../../../common/decorators/public.decorator.js';
import { ParseIdPipe } from '../../../../common/pipes/parse-id.pipe.js';
import { sendAssetContent } from '../../../assets/controllers/asset-content.response.js';
import { StudentViewService } from '../services/student-view.service.js';

/**
 * no-cache: the browser may keep the image but must ask again each time (usually a 304), so a revoked or expired
 * link stops showing it. The teachers' route caches for a year instead.
 */
const SHARED_IMAGE_CACHE_CONTROL = 'private, no-cache';

/** Anonymous endpoints for students (no login). The teacher's endpoints are in StudentLinksController. */
@Public()
@Controller('shared')
export class StudentViewController {
  constructor(private readonly view: StudentViewService) {}

  /** getSharedLink – the worksheet behind a student link, without results. */
  @Get(':code')
  async open(@Param('code') code: string, @Req() req: Request): Promise<SharedLink> {
    return this.view.open(code, req.ip ?? 'unknown');
  }

  /** getSharedAssetContent – an image shown in that worksheet, for <img src>. 304 when the browser's copy is valid. */
  @Get(':code/assets/:assetId/content')
  async image(
    @Param('code') code: string,
    @Param('assetId', ParseIdPipe) assetId: number,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile | undefined> {
    const result = await this.view.image(code, assetId, req.ip ?? 'unknown', ifNoneMatch);
    return sendAssetContent(res, result, { cacheControl: SHARED_IMAGE_CACHE_CONTROL });
  }
}
