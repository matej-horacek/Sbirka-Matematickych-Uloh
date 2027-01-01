import { Module } from '@nestjs/common';
import { repositoryProvider } from '../../../config/data-source.js';
import { AssetsModule } from '../../assets/assets.module.js';
import { WorksheetsModule } from '../../worksheets/worksheets.module.js';
import { StudentLinksController } from './controllers/student-links.controller.js';
import { StudentViewController } from './controllers/student-view.controller.js';
import { MockStudentLinksRepository } from './repositories/mock-student-links.repository.js';
import { PrismaStudentLinksRepository } from './repositories/prisma-student-links.repository.js';
import { STUDENT_LINKS_REPOSITORY } from './repositories/student-links.repository.js';
import { StudentLinksService } from './services/student-links.service.js';
import { StudentViewService } from './services/student-view.service.js';
import { UnknownCodeLimiter } from './services/unknown-code-limiter.js';

// Plan: apps/api/plans/2026-12-13-sharing-split.md.
// Teacher side: /student-links. Student side: @Public /shared/{code}, read-only, no PIN.
@Module({
  imports: [WorksheetsModule, AssetsModule],
  controllers: [StudentLinksController, StudentViewController],
  providers: [
    repositoryProvider(STUDENT_LINKS_REPOSITORY, MockStudentLinksRepository, PrismaStudentLinksRepository),
    StudentLinksService,
    StudentViewService,
    UnknownCodeLimiter,
  ],
})
export class StudentLinksModule {}
