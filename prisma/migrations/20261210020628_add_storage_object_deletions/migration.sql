-- CreateEnum
CREATE TYPE "StorageObjectDeletionStatus" AS ENUM ('PENDING', 'FAILED');

-- CreateTable
CREATE TABLE "storage_object_deletions" (
    "id" UUID NOT NULL,
    "storage_key" VARCHAR(500) NOT NULL,
    "status" "StorageObjectDeletionStatus" NOT NULL DEFAULT 'PENDING',
    "not_before" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "storage_object_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "storage_object_deletions_storage_key_key" ON "storage_object_deletions"("storage_key");

-- CreateIndex
CREATE INDEX "storage_object_deletions_status_not_before_idx" ON "storage_object_deletions"("status", "not_before");
