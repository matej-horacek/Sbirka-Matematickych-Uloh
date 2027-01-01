import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  zModerationReason,
  zUpdateUserRoleRequest,
  type AdminUser,
  type AdminUserPage,
  type ModeratedContent,
  type ModeratedContentPage,
  type ModerationLogPage,
  type ModerationReason,
  type PublishRequestDetail,
  type PublishRequestItem,
  type PublishRequestPage,
  type UpdateUserRoleRequest,
} from '@matematika/contracts';
import { AdminOnly } from '../../../common/decorators/admin-only.decorator.js';
import { CurrentUser, type CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ParseIdPipe } from '../../../common/pipes/parse-id.pipe.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { sendAssetContent } from '../../assets/controllers/asset-content.response.js';
import {
  listPublishRequestsQuery,
  type ListPublishRequestsQuery,
} from '../../publication/dto/list-publish-requests.query.js';
import { PublishRequestsService } from '../../publication/services/publish-requests.service.js';
import { ReviewService } from '../../publication/services/review.service.js';
import {
  contentType,
  listContentQuery,
  listModerationLogQuery,
  listUsersQuery,
  type ContentType,
  type ListContentQuery,
  type ListModerationLogQuery,
  type ListUsersQuery,
} from '../dto/admin.queries.js';
import { AdminLogService } from '../services/admin-log.service.js';
import { AdminUsersService } from '../services/admin-users.service.js';
import { ContentModerationService } from '../services/content-moderation.service.js';

const reasonPipe = new ZodValidationPipe(zModerationReason);
const typePipe = new ZodValidationPipe(contentType);

/** Everything under /admin. @AdminOnly() covers the whole controller, so a new route can't be left open. */
@AdminOnly()
@Controller('admin')
export class AdminController {
  constructor(
    private readonly requests: PublishRequestsService,
    private readonly review: ReviewService,
    private readonly content: ContentModerationService,
    private readonly users: AdminUsersService,
    private readonly log: AdminLogService,
  ) {}

  // ---------- publish requests ----------

  @Get('publish-requests')
  listRequests(
    @Query(new ZodValidationPipe(listPublishRequestsQuery)) q: ListPublishRequestsQuery,
  ): Promise<PublishRequestPage> {
    return this.requests.list(q);
  }

  @Get('publish-requests/:id')
  getRequest(@Param('id', ParseIdPipe) id: number): Promise<PublishRequestDetail> {
    return this.review.get(id);
  }

  @Get('publish-requests/:id/assets/:assetId/content')
  async requestImage(
    @Param('id', ParseIdPipe) id: number,
    @Param('assetId', ParseIdPipe) assetId: number,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile | void> {
    return sendAssetContent(res, await this.review.image(id, assetId, ifNoneMatch), {
      cacheControl: 'private, no-cache',
    });
  }

  @Post('publish-requests/:id/approve')
  @HttpCode(200)
  approve(@CurrentUser() admin: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<PublishRequestItem> {
    return this.review.approve(admin, id);
  }

  @Post('publish-requests/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() admin: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(reasonPipe) body: ModerationReason,
  ): Promise<PublishRequestItem> {
    return this.review.reject(admin, id, body.reason);
  }

  // ---------- public content ----------

  @Get('content/:type')
  listContent(
    @Param('type', typePipe) type: ContentType,
    @Query(new ZodValidationPipe(listContentQuery)) q: ListContentQuery,
  ): Promise<ModeratedContentPage> {
    return this.content.list(type, q);
  }

  @Post('content/:type/:id/block')
  @HttpCode(200)
  block(
    @CurrentUser() admin: CurrentUserData,
    @Param('type', typePipe) type: ContentType,
    @Param('id', ParseIdPipe) id: number,
    @Body(reasonPipe) body: ModerationReason,
  ): Promise<ModeratedContent> {
    return this.content.block(admin, type, id, body.reason);
  }

  @Post('content/:type/:id/unblock')
  @HttpCode(200)
  unblock(
    @CurrentUser() admin: CurrentUserData,
    @Param('type', typePipe) type: ContentType,
    @Param('id', ParseIdPipe) id: number,
  ): Promise<ModeratedContent> {
    return this.content.unblock(admin, type, id);
  }

  @Post('content/:type/:id/remove')
  @HttpCode(200)
  remove(
    @CurrentUser() admin: CurrentUserData,
    @Param('type', typePipe) type: ContentType,
    @Param('id', ParseIdPipe) id: number,
    @Body(reasonPipe) body: ModerationReason,
  ): Promise<ModeratedContent> {
    return this.content.remove(admin, type, id, body.reason);
  }

  // ---------- users ----------

  @Get('users')
  listUsers(@Query(new ZodValidationPipe(listUsersQuery)) q: ListUsersQuery): Promise<AdminUserPage> {
    return this.users.list(q);
  }

  @Post('users/:id/ban')
  @HttpCode(200)
  ban(
    @CurrentUser() admin: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(reasonPipe) body: ModerationReason,
  ): Promise<AdminUser> {
    return this.users.ban(admin, id, body.reason);
  }

  @Post('users/:id/unban')
  @HttpCode(200)
  unban(@CurrentUser() admin: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<AdminUser> {
    return this.users.unban(admin, id);
  }

  @Patch('users/:id/role')
  setRole(
    @CurrentUser() admin: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(zUpdateUserRoleRequest)) body: UpdateUserRoleRequest,
  ): Promise<AdminUser> {
    return this.users.setRole(admin, id, body.role);
  }

  // ---------- log ----------

  @Get('moderation-log')
  listLog(@Query(new ZodValidationPipe(listModerationLogQuery)) q: ListModerationLogQuery): Promise<ModerationLogPage> {
    return this.log.list(q);
  }
}
