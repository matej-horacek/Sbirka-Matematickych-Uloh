-- AlterTable: the image's name in the uploader's library (API contract 3.4.0).
-- Added nullable first so existing rows can get a value, then made required.
ALTER TABLE "asset" ADD COLUMN "name" VARCHAR(200);
UPDATE "asset" SET "name" = 'image-' || "id" WHERE "name" IS NULL;
ALTER TABLE "asset" ALTER COLUMN "name" SET NOT NULL;
