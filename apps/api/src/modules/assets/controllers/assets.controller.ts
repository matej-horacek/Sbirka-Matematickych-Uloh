import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import {FileInterceptor} from "@nestjs/platform-express";
import type {Response} from "express";
import type {Asset, AssetPage} from "@matematika/contracts";
import {AssetsService} from "../services/assets.service.js";
import {CurrentUser, type CurrentUserData} from "../../../common/decorators/current-user.decorator.js";
import {FileTypeValidationPipe, type UploadedImage} from "../../../common/pipes/file-type.pipe.js";
import {ZodValidationPipe} from "../../../common/pipes/zod-validation.pipe.js";
import {ParseIdPipe} from "../../../common/pipes/parse-id.pipe.js";
import {storageConfig} from "../../../config/storage-config.js";
import {type ListAssetsQuery, listAssetsQuery} from "../dto/list-assets.query.js";
import {type AssetContentQuery, assetContentQuery} from "../dto/asset-content.query.js";
import {
  type UpdateAssetBody,
  type UploadAssetBody,
  updateAssetBody,
  uploadAssetBody,
} from "../dto/asset-name.js";

/**
 * private: the answer depends on who is logged in, so only the viewer's browser may keep it (no shared cache).
 * A stored file never changes, so the browser keeps it for a year without asking again.
 */
const CONTENT_CACHE_CONTROL = 'private, max-age=31536000, immutable';

@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  /**
   * uploadAsset. Multer stops reading at the size limit (413 FILE_TOO_LARGE) and refuses a second file
   * or a second text field (400); uploadAssetBody refuses any text field other than `name`.
   * The limit is read once, when this file loads.
   * defParamCharset utf8: the file's name is read as UTF-8 (busboy's default latin1 garbles "úloha.png").
   */
  @Post()
  @UseInterceptors(FileInterceptor('file', {
    limits: {fileSize: storageConfig().maxFileBytes, files: 1, fields: 1},
    defParamCharset: 'utf8',
  }))
  async uploadAsset(
    @UploadedFile(FileTypeValidationPipe) image: UploadedImage,
    @Body(new ZodValidationPipe(uploadAssetBody)) body: UploadAssetBody,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Asset> {
    return this.assets.upload(image, user.id, body.name);
  }

  /** listAssets – your own library (scope=mine, default) or the public library (scope=public), newest first. */
  @Get()
  async getAllAssets(
    @CurrentUser() user: CurrentUserData,
    @Query(new ZodValidationPipe(listAssetsQuery)) query: ListAssetsQuery,
  ): Promise<AssetPage> {
    return this.assets.getAllAssets(user, query);
  }

  /** getAsset – uploader only, otherwise 404. */
  @Get(':id')
  async get(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<Asset> {
    return this.assets.get(user, id);
  }

  /** updateAsset – rename; uploader only, otherwise 404. */
  @Patch(':id')
  async rename(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Body(new ZodValidationPipe(updateAssetBody)) body: UpdateAssetBody,
  ): Promise<Asset> {
    return this.assets.rename(user, id, body);
  }

  /** deleteAsset – soft delete; uploader only, otherwise 404. 204 with no body. */
  @Delete(':id')
  @HttpCode(204)
  async delete(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<void> {
    await this.assets.delete(user, id);
  }

  /** copyAsset – 201: your own new image (same stored file). Anyone who can see the image, otherwise 404. */
  @Post(':id/copy')
  async copy(@CurrentUser() user: CurrentUserData, @Param('id', ParseIdPipe) id: number): Promise<Asset> {
    return this.assets.copy(user, id);
  }

  /** getAssetContent – the image bytes for <img src>. 304 when the browser's cached copy (ETag) is still valid. */
  @Get(':id/content')
  async content(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIdPipe) id: number,
    @Query(new ZodValidationPipe(assetContentQuery)) query: AssetContentQuery,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({passthrough: true}) res: Response,
  ): Promise<StreamableFile | void> {
    const result = await this.assets.content(user, id, ifNoneMatch);

    res.setHeader('ETag', result.etag);
    res.setHeader('Cache-Control', CONTENT_CACHE_CONTROL);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (result.notModified) {
      res.status(304);
      return;
    }

    return new StreamableFile(result.body, {
      type: result.mimeType,
      length: result.sizeBytes,
      disposition: `${query.download ? 'attachment' : 'inline'}; filename="${result.filename}"`,
    });
  }


}
