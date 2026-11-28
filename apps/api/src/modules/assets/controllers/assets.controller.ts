import {Body, Controller, Get, Post, UploadedFile, UseInterceptors} from "@nestjs/common";
import {AssetsService} from "../services/assets.service.js";
import {CurrentUser, CurrentUserData} from "../../../common/decorators/current-user.decorator.js";
import {ZodValidationPipe} from "../../../common/pipes/zod-validation.pipe.js";
import {zUploadAssetRequest} from "@matematika/contracts";
import {FileInterceptor} from "@nestjs/platform-express";
import {FileSizeValidationPipe} from "../../../common/pipes/file-size.pipe.js";


@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService ) {}

  @Get()
  // @UseInterceptors(FileInterceptor('file', {limits: storageConfig()}))
  async test()
  {
    return "Hello create";
    // @CurrentUser() user: CurrentUserData,
    // @UploadedFile(
    //   new FileSizeValidationPipe(),
    // ) file: Express.Multer.File) {
    //   return file;
  }
}
