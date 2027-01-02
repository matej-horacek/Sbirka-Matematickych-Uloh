import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { ModerationLogModule } from '../moderation-log/moderation-log.module.js';
import { ProblemsModule } from '../problems/problems.module.js';
import { PublicationModule } from '../publication/publication.module.js';
import { UsersModule } from '../users/users.module.js';
import { WorksheetsModule } from '../worksheets/worksheets.module.js';
import { AdminController } from './controllers/admin.controller.js';
import { AdminLogService } from './services/admin-log.service.js';
import { AdminUsersService } from './services/admin-users.service.js';
import { ContentModerationService } from './services/content-moderation.service.js';

/** The admin's endpoints. Content is changed only through the facades of its own modules. */
@Module({
  imports: [PublicationModule, ProblemsModule, WorksheetsModule, AssetsModule, UsersModule, ModerationLogModule],
  controllers: [AdminController],
  providers: [ContentModerationService, AdminUsersService, AdminLogService],
})
export class AdminModule {}
