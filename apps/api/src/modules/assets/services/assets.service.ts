import {Inject, Injectable} from "@nestjs/common";
import {ASSETS_REPOSITORY, type AssetsRepository} from "../repositories/assets.repository.js";


@Injectable()
export class AssetsService {
  constructor(@Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepository,

  ) {}

  // async create(asset: UploadAssetRequest): Promise<AssetRow> {
  //
  // }


}
