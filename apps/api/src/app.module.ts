import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { StorageModule } from '@nestjs/storage';
import { AdminGuard } from './common/guards/admin.guard.js';
import { CsrfGuard } from './common/guards/csrf.guard.js';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard.js';
import { createStorageOptions } from './config/storage-config.js';
import { DatabaseModule } from './database/database.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ChaptersModule } from './modules/chapters/chapters.module.js';
import { LicensesModule } from './modules/licenses/licenses.module.js';
import { ProblemsModule } from './modules/problems/problems.module.js';
import { PublicationModule } from './modules/publication/publication.module.js';
import { TagsModule } from './modules/tags/tags.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { WorksheetsModule } from './modules/worksheets/worksheets.module.js';
import {AssetsModule} from "./modules/assets/assets.module.js";
import { StudentLinksModule } from './modules/sharing/student-links/student-links.module.js';
import { TeacherSharesModule } from './modules/sharing/teacher-shares/teacher-shares.module.js';

@Module({
  imports: [
    // Global: StorageDisk / @InjectDisk() can be injected anywhere without importing it again.
    StorageModule.forRootAsync({ useFactory: createStorageOptions }),
    DatabaseModule,
    UsersModule,
    AuthModule,
    LicensesModule,
    TagsModule,
    ChaptersModule,
    ProblemsModule,
    PublicationModule,
    WorksheetsModule,
    AssetsModule,
    StudentLinksModule,
    TeacherSharesModule,
    AdminModule,
  ],
  // Guards run in the order they are listed: the access-cookie login, the CSRF header, then the admin role.
  // Every route needs a login except those marked @Public() (the spec's global cookieAuth).
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard},
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: AdminGuard },
  ],
})
export class AppModule {}
