-- CreateEnum
CREATE TYPE "publish_request_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "publish_target_type" AS ENUM ('PROBLEM', 'WORKSHEET', 'ASSET');

-- AlterEnum
ALTER TYPE "audit_target_type" ADD VALUE 'ASSET';

-- CreateTable
CREATE TABLE "publish_request" (
    "id" SERIAL NOT NULL,
    "requester_id" INTEGER NOT NULL,
    "target_type" "publish_target_type" NOT NULL,
    "target_id" INTEGER NOT NULL,
    "target_name" VARCHAR(255) NOT NULL,
    "license_id" INTEGER,
    "fingerprint" VARCHAR(64) NOT NULL,
    "status" "publish_request_status" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "resolved_by" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(6),

    CONSTRAINT "publish_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "publish_request_status_created_at_idx" ON "publish_request"("status", "created_at");

-- CreateIndex
CREATE INDEX "publish_request_target_type_target_id_idx" ON "publish_request"("target_type", "target_id");

-- CreateIndex
CREATE INDEX "publish_request_requester_id_created_at_idx" ON "publish_request"("requester_id", "created_at");

-- AddForeignKey
ALTER TABLE "publish_request" ADD CONSTRAINT "publish_request_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "publish_request" ADD CONSTRAINT "publish_request_resolved_by_fkey" FOREIGN KEY ("resolved_by") REFERENCES "user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "publish_request" ADD CONSTRAINT "publish_request_license_id_fkey" FOREIGN KEY ("license_id") REFERENCES "license"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

