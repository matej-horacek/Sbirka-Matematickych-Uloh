import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import type { ChapterList, ChapterNode } from '@matematika/contracts';
import { CurrentUser, type CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ParseIdPipe } from '../../../common/pipes/parse-id.pipe.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import {
  createChapterBody,
  updateChapterBody,
  type CreateChapterBody,
  type UpdateChapterBody,
} from '../dto/chapter.body.js';
import { ChaptersService } from '../services/chapters.service.js';

@Controller('chapters')
export class ChaptersController {
  constructor(private readonly chapters: ChaptersService) {}

  /** listChapters – any logged-in teacher; global + own personal chapters. */
  @Get()
  async list(@CurrentUser() user: CurrentUserData): Promise<ChapterList> {
    return this.chapters.list(user.id);
  }

  /** createChapter – any logged-in teacher; the new chapter is personal. */
  @Post()
  async create(
    @CurrentUser() user: CurrentUserData,
    @Body(new ZodValidationPipe(createChapterBody)) body: CreateChapterBody,
  ): Promise<ChapterNode> {
    return this.chapters.create(user.id, body);
  }

  /** updateChapter – the owner renames or moves a personal chapter. */
  @Patch(':id')
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(updateChapterBody)) body: UpdateChapterBody,
  ): Promise<ChapterNode> {
    return this.chapters.update(user.id, id, body);
  }

  /** deleteChapter – the owner; subchapters move up, and it is taken off all problems and worksheets. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<void> {
    await this.chapters.remove(user.id, id);
  }
}
