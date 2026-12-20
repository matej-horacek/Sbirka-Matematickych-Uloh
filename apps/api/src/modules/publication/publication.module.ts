import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { LicensesModule } from '../licenses/licenses.module.js';
import { ProblemsModule } from '../problems/problems.module.js';
import { PublicationLinksModule } from '../publication-links/publication-links.module.js';
import { WorksheetsModule } from '../worksheets/worksheets.module.js';
import { PublicationController } from './controllers/publication.controller.js';
import { PublicationService } from './services/publication.service.js';

// TODO: review (D-29/D-51) becomes a gate in front of the apply step; it is switched off for now (D-60).
@Module({
  imports: [ProblemsModule, WorksheetsModule, AssetsModule, LicensesModule, PublicationLinksModule],
  controllers: [PublicationController],
  providers: [PublicationService],
})
export class PublicationModule {}
