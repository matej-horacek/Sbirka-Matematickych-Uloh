import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { SharedLink } from '@matematika/contracts';
import { Public } from '../../../../common/decorators/public.decorator.js';
import { StudentViewService } from '../services/student-view.service.js';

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
}
