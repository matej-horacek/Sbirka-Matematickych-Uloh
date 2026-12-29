import { Module } from '@nestjs/common';
import { repositoryProvider } from '../../../config/data-source.js';
import { UsersModule } from '../../users/users.module.js';
import { TeacherSharesController } from './controllers/teacher-shares.controller.js';
import { MockTeacherSharesRepository } from './repositories/mock-teacher-shares.repository.js';
import { PrismaTeacherSharesRepository } from './repositories/prisma-teacher-shares.repository.js';
import { TEACHER_SHARES_REPOSITORY } from './repositories/teacher-shares.repository.js';
import { TeacherSharesService } from './services/teacher-shares.service.js';

// Plan: apps/api/plans/2026-12-13-sharing-split.md. Share problems, worksheets and images with named teachers.
// Content modules never import this module: they read the share tables directly for visibility (step 5).
@Module({
  imports: [UsersModule],
  controllers: [TeacherSharesController],
  providers: [
    repositoryProvider(TEACHER_SHARES_REPOSITORY, MockTeacherSharesRepository, PrismaTeacherSharesRepository),
    TeacherSharesService,
  ],
})
export class TeacherSharesModule {}
