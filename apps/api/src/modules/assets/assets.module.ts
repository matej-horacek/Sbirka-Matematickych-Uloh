import {Module} from "@nestjs/common";
import {AssetsController} from "./controllers/assets.controller.js";
import {AssetsService} from "./services/assets.service.js";
import {storageConfig} from "../../config/storage-config.js";
import {MulterModule} from "@nestjs/platform-express";
import {repositoryProvider} from "../../config/data-source.js";
import {MockAssetsRepository} from "./repositories/mock-assets.repository.js";
import {PrismaAssetsRepository} from "./repositories/prisma-assets.repository.js";
import {ASSETS_REPOSITORY} from "./repositories/assets.repository.js";

@Module({
  // imports: [
  // ],
  controllers: [AssetsController],
  providers: [AssetsService, repositoryProvider(ASSETS_REPOSITORY, MockAssetsRepository, PrismaAssetsRepository)],
  exports: [AssetsService]
})
export class AssetsModule {}
