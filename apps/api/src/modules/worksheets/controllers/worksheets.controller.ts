import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  zCreateWorksheetBody,
  zUpdateWorksheetBody,
  zAddWorksheetItemBody,
  zReorderWorksheetItemBody,
  type AddItemRequest,
  type ReorderItemRequest,
  type WorksheetCreate,
  type WorksheetDetail,
  type WorksheetPage,
  type WorksheetPatch,
} from '@matematika/contracts';
import { CurrentUser, type CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ParseIdPipe } from '../../../common/pipes/parse-id.pipe.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { listWorksheetsQuery, type ListWorksheetsQuery } from '../dto/list-worksheets.query.js';
import { WorksheetsService } from '../services/worksheets.service.js';

// Routes, validation, one service call each. No rules here: they live in the service and domain/.
@Controller('worksheets')
export class WorksheetsController {
  constructor(private readonly worksheets: WorksheetsService) {}

  /** listWorksheets – any logged-in teacher; scope=mine (own working worksheets) or public (published ones). */
  @Get()
  async list(
    @CurrentUser() user: CurrentUserData,
    @Query(new ZodValidationPipe(listWorksheetsQuery)) query: ListWorksheetsQuery,
  ): Promise<WorksheetPage> {
    return this.worksheets.list(user, query);
  }

  /** createWorksheet – any logged-in teacher. 201. */
  @Post()
  async create(
    @CurrentUser() user: CurrentUserData,
    @Body(new ZodValidationPipe(zCreateWorksheetBody)) body: WorksheetCreate,
  ): Promise<WorksheetDetail> {
    return this.worksheets.create(user, body);
  }

  /** getWorksheet – the author, or anyone when published. */
  @Get(':id')
  async get(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<WorksheetDetail> {
    return this.worksheets.get(user, id);
  }

  /** updateWorksheet – author only, with lockVersion. */
  @Patch(':id')
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(zUpdateWorksheetBody)) body: WorksheetPatch,
  ): Promise<WorksheetDetail> {
    return this.worksheets.update(user, id, body);
  }

  /** deleteWorksheet – author only, soft delete. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<void> {
    await this.worksheets.remove(user, id);
  }

  /** copyWorksheet – 201: your own new worksheet from copies of its problems. Anyone who can see it, else 404. */
  @Post(':id/copy')
  async copy(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<WorksheetDetail> {
    return this.worksheets.copy(user, id);
  }

  /** addWorksheetItem – author only. 200 (not 201) with the whole worksheet. */
  @Post(':id/items')
  @HttpCode(200)
  async addItem(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(zAddWorksheetItemBody)) body: AddItemRequest,
  ): Promise<WorksheetDetail> {
    return this.worksheets.addItem(user, id, body);
  }

  /** reorderWorksheetItem – author only. */
  @Patch(':id/items/:itemId')
  async reorderItem(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Param('itemId', ParseIdPipe) itemId: number,
    @Body(new ZodValidationPipe(zReorderWorksheetItemBody)) body: ReorderItemRequest,
  ): Promise<WorksheetDetail> {
    return this.worksheets.reorderItem(user, id, itemId, body);
  }

  /** removeWorksheetItem – author only; the lock travels in If-Match. 200 with the whole worksheet. */
  @Delete(':id/items/:itemId')
  @HttpCode(200)
  async removeItem(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Param('itemId', ParseIdPipe) itemId: number,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<WorksheetDetail> {
    return this.worksheets.removeItem(user, id, itemId, ifMatch);
  }
}
