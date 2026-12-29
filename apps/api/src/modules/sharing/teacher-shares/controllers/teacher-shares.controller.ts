import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { ReceivedTeacherSharePage, TeacherShare, TeacherSharePage } from '@matematika/contracts';
import { CurrentUser, type CurrentUserData } from '../../../../common/decorators/current-user.decorator.js';
import { ParseIdPipe } from '../../../../common/pipes/parse-id.pipe.js';
import { ZodValidationPipe } from '../../../../common/pipes/zod-validation.pipe.js';
import { type CreateTeacherShareBody, createTeacherShareBody } from '../dto/create-teacher-share.body.js';
import {
  type ListReceivedTeacherSharesQuery,
  listReceivedTeacherSharesQuery,
} from '../dto/list-received-teacher-shares.query.js';
import { type ListTeacherSharesQuery, listTeacherSharesQuery } from '../dto/list-teacher-shares.query.js';
import { TeacherSharesService } from '../services/teacher-shares.service.js';

/** Teacher-share endpoints (logged in): the owner's and the recipient's. */
@Controller('teacher-shares')
export class TeacherSharesController {
  constructor(private readonly shares: TeacherSharesService) {}

  /** listTeacherShares – your own shares, one row per item and recipient, newest first. */
  @Get()
  async list(
    @CurrentUser() user: CurrentUserData,
    @Query(new ZodValidationPipe(listTeacherSharesQuery)) query: ListTeacherSharesQuery,
  ): Promise<TeacherSharePage> {
    return this.shares.list(user, query);
  }

  /** listReceivedTeacherShares – what others shared with you, newest first. */
  @Get('received')
  async listReceived(
    @CurrentUser() user: CurrentUserData,
    @Query(new ZodValidationPipe(listReceivedTeacherSharesQuery)) query: ListReceivedTeacherSharesQuery,
  ): Promise<ReceivedTeacherSharePage> {
    return this.shares.listReceived(user, query);
  }

  /** createTeacherShare – 201 with the item and the recipient (also when it was already shared with them). */
  @Post()
  async create(
    @CurrentUser() user: CurrentUserData,
    @Body(new ZodValidationPipe(createTeacherShareBody)) body: CreateTeacherShareBody,
  ): Promise<TeacherShare> {
    return this.shares.create(user, body);
  }

  /** removeTeacherShareRecipient – 204; the teacher loses access at once. */
  @Delete(':id/recipients/:userId')
  @HttpCode(204)
  async removeRecipient(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Param('userId', ParseIdPipe) userId: number,
  ): Promise<void> {
    await this.shares.removeRecipient(user, id, userId);
  }
}
