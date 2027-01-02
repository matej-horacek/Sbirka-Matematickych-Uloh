import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import type { TagPage, TagRef } from '@matematika/contracts';
import { CurrentUser, type CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ParseIdPipe } from '../../../common/pipes/parse-id.pipe.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { listTagsQuery, type ListTagsQuery } from '../dto/list-tags.query.js';
import { tagBody, type TagBody } from '../dto/tag.body.js';
import { TagsService } from '../services/tags.service.js';

@Controller('tags')
export class TagsController {
  constructor(private readonly tags: TagsService) {}

  /** listTags – any logged-in teacher; global + own personal tags. */
  @Get()
  async list(
    @CurrentUser() user: CurrentUserData,
    @Query(new ZodValidationPipe(listTagsQuery)) query: ListTagsQuery,
  ): Promise<TagPage> {
    return this.tags.list(user.id, query.q, query.page, query.limit);
  }

  /** createTag – any logged-in teacher; the new tag is personal. */
  @Post()
  async create(
    @CurrentUser() user: CurrentUserData,
    @Body(new ZodValidationPipe(tagBody)) body: TagBody,
  ): Promise<TagRef> {
    return this.tags.create(user.id, body.name);
  }

  /** updateTag – the owner renames a personal tag. */
  @Patch(':id')
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(tagBody)) body: TagBody,
  ): Promise<TagRef> {
    return this.tags.rename(user.id, id, body.name);
  }

  /** deleteTag – the owner; also takes the tag off all problems and worksheets. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<void> {
    await this.tags.remove(user.id, id);
  }
}
