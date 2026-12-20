-- Publication (D-54, D-58, D-63) and share link targets (apps/api/plans/2026-12-05-sharing-schema.md).
-- One migration for both features: after it, the schema is frozen for the parallel work on pub-share.

-- DropIndex
DROP INDEX "asset_storage_key_key";

-- AlterTable
ALTER TABLE "asset" ADD COLUMN     "publish_status" "publish_status" NOT NULL DEFAULT 'PRIVATE';

-- AlterTable
ALTER TABLE "share_link" ADD COLUMN     "asset_id" INTEGER,
ADD COLUMN     "label" VARCHAR(60),
ADD COLUMN     "password_hash" VARCHAR(255);

-- CreateTable
CREATE TABLE "asset_publication" (
    "private_asset_id" INTEGER NOT NULL,
    "public_asset_id" INTEGER NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_publication_pkey" PRIMARY KEY ("private_asset_id")
);

-- CreateTable
CREATE TABLE "problem_publication" (
    "private_problem_id" INTEGER NOT NULL,
    "public_problem_id" INTEGER NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "problem_publication_pkey" PRIMARY KEY ("private_problem_id")
);

-- CreateTable
CREATE TABLE "worksheet_publication" (
    "private_worksheet_id" INTEGER NOT NULL,
    "public_worksheet_id" INTEGER NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "worksheet_publication_pkey" PRIMARY KEY ("private_worksheet_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "asset_publication_public_asset_id_key" ON "asset_publication"("public_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "problem_publication_public_problem_id_key" ON "problem_publication"("public_problem_id");

-- CreateIndex
CREATE UNIQUE INDEX "worksheet_publication_public_worksheet_id_key" ON "worksheet_publication"("public_worksheet_id");

-- CreateIndex
CREATE INDEX "asset_storage_key_idx" ON "asset"("storage_key");

-- CreateIndex
CREATE INDEX "share_link_worksheet_id_idx" ON "share_link"("worksheet_id");

-- CreateIndex
CREATE INDEX "share_link_problem_id_idx" ON "share_link"("problem_id");

-- CreateIndex
CREATE INDEX "share_link_asset_id_idx" ON "share_link"("asset_id");

-- AddForeignKey
ALTER TABLE "asset_publication" ADD CONSTRAINT "asset_publication_private_asset_id_fkey" FOREIGN KEY ("private_asset_id") REFERENCES "asset"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "asset_publication" ADD CONSTRAINT "asset_publication_public_asset_id_fkey" FOREIGN KEY ("public_asset_id") REFERENCES "asset"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "problem_publication" ADD CONSTRAINT "problem_publication_private_problem_id_fkey" FOREIGN KEY ("private_problem_id") REFERENCES "problem"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "problem_publication" ADD CONSTRAINT "problem_publication_public_problem_id_fkey" FOREIGN KEY ("public_problem_id") REFERENCES "problem"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "asset"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "worksheet_publication" ADD CONSTRAINT "worksheet_publication_private_worksheet_id_fkey" FOREIGN KEY ("private_worksheet_id") REFERENCES "worksheet"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "worksheet_publication" ADD CONSTRAINT "worksheet_publication_public_worksheet_id_fkey" FOREIGN KEY ("public_worksheet_id") REFERENCES "worksheet"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Hand-written below: Prisma cannot express CHECKs or data steps.

-- D-54: a working row is never its own public copy.
ALTER TABLE "problem_publication" ADD CONSTRAINT "problem_publication_distinct_chk"
    CHECK ("private_problem_id" <> "public_problem_id");
ALTER TABLE "worksheet_publication" ADD CONSTRAINT "worksheet_publication_distinct_chk"
    CHECK ("private_worksheet_id" <> "public_worksheet_id");
ALTER TABLE "asset_publication" ADD CONSTRAINT "asset_publication_distinct_chk"
    CHECK ("private_asset_id" <> "public_asset_id");

-- D-63: rows published in place (the old model) become working rows again. Dev and seed data only;
-- the seed publishes through the publication service.
UPDATE "problem" SET "publish_status" = 'PRIVATE' WHERE "publish_status" IN ('PUBLISHED', 'REVIEWING');
UPDATE "worksheet" SET "publish_status" = 'PRIVATE' WHERE "publish_status" IN ('PUBLISHED', 'REVIEWING');

-- Dev data only: drop share links that would break the one-target rule.
DELETE FROM "share_link" WHERE num_nonnulls("worksheet_id", "problem_id", "asset_id") <> 1;

-- A share link points at exactly one item: a worksheet, a problem or an asset.
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_one_target_chk"
    CHECK (num_nonnulls("worksheet_id", "problem_id", "asset_id") = 1);
