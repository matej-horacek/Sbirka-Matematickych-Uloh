import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  zPublishRequest,
  type Asset,
  type ProblemDetail,
  type PublishRequest,
  type WorksheetDetail,
} from '@matematika/contracts';
import { CurrentUser, type CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ParseIdPipe } from '../../../common/pipes/parse-id.pipe.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { PublicationService } from '../services/publication.service.js';

/**
 * Publish and withdraw for problems, worksheets and images. The paths live under each resource, but the
 * decisions are all here (PublicationService). Every endpoint returns the caller's WORKING row with
 * `publication` pointing at its public copy.
 */
@Controller()
export class PublicationController {
  constructor(private readonly publication: PublicationService) {}

  /** publishProblem – the author, if verified or trusted. */
  @Post('problems/:id/publish')
  @HttpCode(200)
  publishProblem(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(zPublishRequest)) body: PublishRequest | undefined,
  ): Promise<ProblemDetail> {
    return this.publication.publishProblem(user, id, body ?? {});
  }

  /** withdrawProblem – the author. */
  @Post('problems/:id/withdraw')
  @HttpCode(200)
  withdrawProblem(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<ProblemDetail> {
    return this.publication.withdrawProblem(user, id);
  }

  /** publishWorksheet – the author, if verified or trusted; publishes its problems too. */
  @Post('worksheets/:id/publish')
  @HttpCode(200)
  publishWorksheet(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(zPublishRequest)) body: PublishRequest | undefined,
  ): Promise<WorksheetDetail> {
    return this.publication.publishWorksheet(user, id, body ?? {});
  }

  /** withdrawWorksheet – the author. */
  @Post('worksheets/:id/withdraw')
  @HttpCode(200)
  withdrawWorksheet(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
  ): Promise<WorksheetDetail> {
    return this.publication.withdrawWorksheet(user, id);
  }

  /** publishAsset – the uploader, if verified or trusted. */
  @Post('assets/:id/publish')
  @HttpCode(200)
  publishAsset(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(zPublishRequest)) body: PublishRequest | undefined,
  ): Promise<Asset> {
    return this.publication.publishAsset(user, id, body ?? {});
  }

  /** withdrawAsset – the uploader. */
  @Post('assets/:id/withdraw')
  @HttpCode(200)
  withdrawAsset(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<Asset> {
    return this.publication.withdrawAsset(user, id);
  }
}
