import {Injectable} from "@nestjs/common";
import { AssetsRepository, NewAsset} from "./assets.repository.js";
import {AssetsService} from "../services/assets.service.js";
import {AssetRow} from "../../../database/mock-database.js";
import {PrismaService} from "../../../database/prisma.service.js";

@Injectable()
export class PrismaAssetsRepository implements AssetsRepository {
  constructor(private readonly prisma: PrismaService ) {
  }

  findById(id: number, userId: number): Promise<AssetRow | undefined> {
        throw new Error("Method not implemented.");
    }
    insert(data: NewAsset): Promise<AssetRow> {
        throw new Error("Method not implemented.");
    }
    softDelete(id: number): Promise<void> {
        throw new Error("Method not implemented.");
    }
    findMany(userId: number, page: number, limit: number): Promise<{ rows: AssetRow[]; total: number; }> {
        throw new Error("Method not implemented.");
    }

}
