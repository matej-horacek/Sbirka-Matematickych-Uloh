-- D-71: an attached image is shown below the problem. Images in the text have their own width and alignment,
-- so RIGHT and the sizes go away. Saved sizes are not kept.
UPDATE "attachment" SET "placement" = 'BELOW' WHERE "placement" = 'RIGHT';

-- AlterTable
ALTER TABLE "attachment" DROP COLUMN "size";

-- DropEnum
DROP TYPE "attachment_size";

-- AlterEnum: PostgreSQL can't remove a value from an enum, so the type is replaced.
CREATE TYPE "attachment_placement_new" AS ENUM ('BELOW', 'INLINE');
ALTER TABLE "attachment" ALTER COLUMN "placement" DROP DEFAULT;
ALTER TABLE "attachment" ALTER COLUMN "placement" TYPE "attachment_placement_new"
  USING ("placement"::text::"attachment_placement_new");
DROP TYPE "attachment_placement";
ALTER TYPE "attachment_placement_new" RENAME TO "attachment_placement";
ALTER TABLE "attachment" ALTER COLUMN "placement" SET DEFAULT 'BELOW';
