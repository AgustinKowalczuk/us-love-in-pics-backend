-- CreateEnum
CREATE TYPE "MemoryMediaUploadStatus" AS ENUM ('PENDING', 'COMPLETED', 'EXPIRED');

-- AlterTable
ALTER TABLE "boards" ADD COLUMN     "storage_reserved_bytes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "storage_used_bytes" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "memory_media" ADD COLUMN     "size_bytes" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "memory_media_uploads" (
    "id" UUID NOT NULL,
    "memory_id" UUID NOT NULL,
    "storage_key" VARCHAR(500) NOT NULL,
    "media_type" "MediaType" NOT NULL,
    "content_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "taken_at" DATE,
    "description" VARCHAR(500),
    "position" INTEGER NOT NULL,
    "status" "MemoryMediaUploadStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "board_id" UUID NOT NULL,

    CONSTRAINT "memory_media_uploads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "memory_media_uploads_storage_key_key" ON "memory_media_uploads"("storage_key");

-- CreateIndex
CREATE INDEX "memory_media_uploads_board_id_status_expires_at_idx" ON "memory_media_uploads"("board_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "memory_media_uploads_memory_id_status_idx" ON "memory_media_uploads"("memory_id", "status");

-- AddForeignKey
ALTER TABLE "memory_media_uploads" ADD CONSTRAINT "memory_media_uploads_memory_id_fkey" FOREIGN KEY ("memory_id") REFERENCES "memories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_media_uploads" ADD CONSTRAINT "memory_media_uploads_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "boards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
