import {
  Body,
  Controller, FileTypeValidator,
  Get,
  MaxFileSizeValidator,
  ParseFilePipe,
  Post,
  UploadedFile,
  UseInterceptors
} from "@nestjs/common";
import {AssetsService} from "../services/assets.service.js";
import {CurrentUser, type CurrentUserData} from "../../../common/decorators/current-user.decorator.js";
import {ZodValidationPipe} from "../../../common/pipes/zod-validation.pipe.js";
import {zUploadAssetRequest} from "@matematika/contracts";
import {FileInterceptor} from "@nestjs/platform-express";
import {FileSizeValidationPipe} from "../../../common/pipes/file-size.pipe.js";
import {Public} from '../../../common/decorators/public.decorator.js';
import {Multer} from "multer";
import {AssetRow} from "../../../database/mock-database.js";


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

  @Post()
  @UseInterceptors(
    FileInterceptor('file'))
  async uploadAsset(@UploadedFile(
    new ParseFilePipe({
      validators: [
        new MaxFileSizeValidator({ maxSize: 5* 1024 * 1024}),
        new FileTypeValidator({ fileType: /^image\/(png|jpeg|webp)$/ })
      ]
    })
  ) asset: Express.Multer.File, @CurrentUser() user: CurrentUserData): Promise<AssetRow>
  {
    console.log("upload asset " + asset);
    console.log(asset.size);
    return this.assets.upload(asset, user.id)
  }

  @Post('file')
  @UseInterceptors(FileInterceptor('file'))
  uploadFileAndValidate(@UploadedFile(
    new FileSizeValidationPipe(),
    // other pipes can be added here
  ) file: Express.Multer.File, ) {
    return file;
  }

}
