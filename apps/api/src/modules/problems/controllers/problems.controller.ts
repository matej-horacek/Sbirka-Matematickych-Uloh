import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  zAddProblemAttachmentBody,
  zAddSetChildBody,
  zCreateProblemBody,
  zReorderSetChildBody,
  zUpdateProblemAttachmentBody,
  zUpdateProblemBody,
  type AddAttachmentRequest,
  type AddChildRequest,
  type ReorderChildRequest,
  type ProblemCreate,
  type ProblemDetail,
  type ProblemList,
  type ProblemPage,
  type ProblemPatch,
  type UpdateAttachmentRequest,
} from '@matematika/contracts';
import { CurrentUser, type CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ParseIdPipe } from '../../../common/pipes/parse-id.pipe.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { listProblemsQuery, type ListProblemsQuery } from '../dto/list-problems.query.js';
import { ProblemsService } from '../services/problems.service.js';

// Routes, validation, one service call each. No rules here: they live in services and domain/.
@Controller('problems')
export class ProblemsController {
  constructor(private readonly problems: ProblemsService) {}

  /** listProblems – any logged-in teacher. */
  @Get()
  async list(
    @CurrentUser() user: CurrentUserData,
    @Query(new ZodValidationPipe(listProblemsQuery)) query: ListProblemsQuery,
  ): Promise<ProblemPage> {
    return this.problems.list(user, query);
  }

  /** createProblem – any logged-in teacher. */
  @Post()
  async create(
    @CurrentUser() user: CurrentUserData,
    @Body(new ZodValidationPipe(zCreateProblemBody)) body: ProblemCreate,
  ): Promise<ProblemDetail> {
    return this.problems.create(user, body);
  }

  /** getProblem – the author, or anyone when published. */
  @Get(':id')
  async get(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<ProblemDetail> {
    return this.problems.get(user, id);
  }

  /** updateProblem – author only. 200 applied, 202 waiting for review. */
  @Patch(':id')
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(zUpdateProblemBody)) body: ProblemPatch,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProblemDetail> {
    const { accepted, problem } = await this.problems.update(user, id, body);
    res.status(accepted ? 202 : 200);
    return problem;
  }

  /** deleteProblem – author only, soft delete. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<void> {
    await this.problems.remove(user, id);
  }

  /** copyProblem – anyone who can see the problem. */
  @Post(':id/copy')
  async copy(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<ProblemDetail> {
    return this.problems.copy(user, id);
  }

  /** addSetChild – the set's author. 200 applied, 202 waiting for review. */
  @Post(':id/children')
  async addChild(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(zAddSetChildBody)) body: AddChildRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProblemDetail> {
    const { accepted, problem } = await this.problems.addSetChild(user, id, body);
    res.status(accepted ? 202 : 200);
    return problem;
  }

  /** reorderSetChild – the set's author. 200 applied, 202 waiting for review. */
  @Patch(':id/children/:childId')
  async reorderChild(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Param('childId', ParseIdPipe) childId: number,
    @Body(new ZodValidationPipe(zReorderSetChildBody)) body: ReorderChildRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProblemDetail> {
    const { accepted, problem } = await this.problems.reorderSetChild(user, id, childId, body);
    res.status(accepted ? 202 : 200);
    return problem;
  }

  /** removeSetChild – the set's author; the lock travels in If-Match. 200 with the whole set. */
  @Delete(':id/children/:childId')
  async removeChild(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Param('childId', ParseIdPipe) childId: number,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProblemDetail> {
    const { accepted, problem } = await this.problems.removeSetChild(user, id, childId, ifMatch);
    res.status(accepted ? 202 : 200);
    return problem;
  }

  /** addProblemAttachment – author only, an image from their own library. 200 with the whole problem. */
  @Post(':id/attachments')
  @HttpCode(200)
  async addAttachment(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(zAddProblemAttachmentBody)) body: AddAttachmentRequest,
  ): Promise<ProblemDetail> {
    return this.problems.addAttachment(user, id, body);
  }

  /** updateProblemAttachment – author only: move and/or resize. 200 with the whole problem. */
  @Patch(':id/attachments/:assetId')
  async updateAttachment(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Param('assetId', ParseIdPipe) assetId: number,
    @Body(new ZodValidationPipe(zUpdateProblemAttachmentBody)) body: UpdateAttachmentRequest,
  ): Promise<ProblemDetail> {
    return this.problems.updateAttachment(user, id, assetId, body);
  }

  /** removeProblemAttachment – author only; the lock travels in If-Match. 200 with the whole problem. */
  @Delete(':id/attachments/:assetId')
  async removeAttachment(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Param('assetId', ParseIdPipe) assetId: number,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<ProblemDetail> {
    return this.problems.removeAttachment(user, id, assetId, ifMatch);
  }

  /** dissolveSet – author only, only on a set. */
  @Post(':id/dissolve')
  @HttpCode(200)
  async dissolve(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<ProblemList> {
    return this.problems.dissolve(user, id);
  }
}
