import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, type CurrentUserData } from '../../../../common/decorators/current-user.decorator.js';
import { ParseIdPipe } from '../../../../common/pipes/parse-id.pipe.js';
import { ZodValidationPipe } from '../../../../common/pipes/zod-validation.pipe.js';
import { type CreateStudentLinkBody, createStudentLinkBody } from '../dto/create-student-link.body.js';
import { type ListStudentLinksQuery, listStudentLinksQuery } from '../dto/list-student-links.query.js';
import { StudentLinksService } from '../services/student-links.service.js';
import type { StudentLink, StudentLinkPage } from '@matematika/contracts';

/** Owner endpoints (logged in). The anonymous `/shared/{code}` endpoints live in a separate controller. */
@Controller('student-links')
export class StudentLinksController {
  constructor(private readonly links: StudentLinksService) {}

  /** createStudentLink – 201 with the new link. */
  @Post()
  async create(
    @CurrentUser() user: CurrentUserData,
    @Body(new ZodValidationPipe(createStudentLinkBody)) body: CreateStudentLinkBody,
  ): Promise<StudentLink> {
    return this.links.create(user, body);
  }

  /** listStudentLinks – your own links, optionally for one worksheet. */
  @Get()
  async list(
    @CurrentUser() user: CurrentUserData,
    @Query(new ZodValidationPipe(listStudentLinksQuery)) query: ListStudentLinksQuery,
  ): Promise<StudentLinkPage> {
    return this.links.list(user, query);
  }

  /** revokeStudentLink – 204; repeating it is harmless. */
  @Delete(':id')
  @HttpCode(204)
  async revoke(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<void> {
    await this.links.revoke(user, id);
  }
}
