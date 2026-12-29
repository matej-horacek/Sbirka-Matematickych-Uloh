-- Sharing split (plan: apps/api/plans/2026-12-13-sharing-split.md).
-- Student links (share_link) point at worksheets only and have no PIN; teacher shares go to named recipients
-- (teacher_share + share_recipient) and replace problem_share / worksheet_share.

-- Raw SQL: the old one-target CHECK spans problem_id / asset_id, which are dropped below.
ALTER TABLE "share_link" DROP CONSTRAINT IF EXISTS "share_link_one_target_chk";

-- Dev data only: old links may point at problems or assets and use base62 codes that the
-- Crockford lookup can't read. Must run before worksheet_id becomes NOT NULL.
DELETE FROM "share_link";

-- DropForeignKey
ALTER TABLE "problem_share" DROP CONSTRAINT "problem_share_problem_id_fkey";

-- DropForeignKey
ALTER TABLE "problem_share" DROP CONSTRAINT "problem_share_recipient_id_fkey";

-- DropForeignKey
ALTER TABLE "share_link" DROP CONSTRAINT "share_link_problem_id_fkey";

-- DropForeignKey
ALTER TABLE "share_link" DROP CONSTRAINT "share_link_asset_id_fkey";

-- DropForeignKey
ALTER TABLE "worksheet_share" DROP CONSTRAINT "worksheet_share_recipient_id_fkey";

-- DropForeignKey
ALTER TABLE "worksheet_share" DROP CONSTRAINT "worksheet_share_worksheet_id_fkey";

-- DropIndex
DROP INDEX "share_link_problem_id_idx";

-- DropIndex
DROP INDEX "share_link_asset_id_idx";

-- AlterTable
ALTER TABLE "share_link" DROP COLUMN "asset_id",
DROP COLUMN "include_solutions",
DROP COLUMN "password_hash",
DROP COLUMN "problem_id",
ADD COLUMN     "show_results" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "worksheet_id" SET NOT NULL;

-- DropTable
DROP TABLE "problem_share";

-- DropTable
DROP TABLE "worksheet_share";

-- CreateTable
CREATE TABLE "share_recipient" (
    "share_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "share_recipient_pkey" PRIMARY KEY ("share_id","user_id")
);

-- CreateTable
CREATE TABLE "teacher_share" (
    "id" SERIAL NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "worksheet_id" INTEGER,
    "problem_id" INTEGER,
    "asset_id" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_share_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "share_recipient_user_id_idx" ON "share_recipient"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_share_worksheet_id_key" ON "teacher_share"("worksheet_id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_share_problem_id_key" ON "teacher_share"("problem_id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_share_asset_id_key" ON "teacher_share"("asset_id");

-- CreateIndex
CREATE INDEX "teacher_share_owner_id_idx" ON "teacher_share"("owner_id");

-- AddForeignKey
ALTER TABLE "share_recipient" ADD CONSTRAINT "share_recipient_share_id_fkey" FOREIGN KEY ("share_id") REFERENCES "teacher_share"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "share_recipient" ADD CONSTRAINT "share_recipient_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "teacher_share" ADD CONSTRAINT "teacher_share_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "teacher_share" ADD CONSTRAINT "teacher_share_worksheet_id_fkey" FOREIGN KEY ("worksheet_id") REFERENCES "worksheet"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "teacher_share" ADD CONSTRAINT "teacher_share_problem_id_fkey" FOREIGN KEY ("problem_id") REFERENCES "problem"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "teacher_share" ADD CONSTRAINT "teacher_share_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "asset"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Raw SQL: a teacher share points at exactly one item: a worksheet, a problem or an asset.
ALTER TABLE "teacher_share" ADD CONSTRAINT "teacher_share_one_target_chk"
	CHECK (num_nonnulls("worksheet_id", "problem_id", "asset_id") = 1);
