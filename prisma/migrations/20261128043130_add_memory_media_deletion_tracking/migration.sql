-- CreateEnum
CREATE TYPE "MemoryMediaDeletionStatus" AS ENUM ('PENDING', 'FAILED');

-- AlterTable
ALTER TABLE "memory_media" ADD COLUMN     "deletion_requested_at" TIMESTAMP(3),
ADD COLUMN     "deletion_status" "MemoryMediaDeletionStatus";

-- CreateIndex
CREATE INDEX "memory_media_deletion_status_deletion_requested_at_idx" ON "memory_media"("deletion_status", "deletion_requested_at");
