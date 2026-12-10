import { prisma } from "../../config/prisma.js";
import { storageService } from "./storage.service.js";

const DEFAULT_BATCH_SIZE = 50;

/**
 * Processes queued storage object deletions and preserves failures for retry.
 */
export async function processPendingStorageObjectDeletions(
  batchSize = DEFAULT_BATCH_SIZE,
) {
  const deletions = await prisma.storageObjectDeletion.findMany({
    where: {
      status: {
        in: ["PENDING", "FAILED"],
      },
      notBefore: {
        lte: new Date(),
      },
    },
    select: {
      id: true,
      storageKey: true,
    },
    orderBy: {
      notBefore: "asc",
    },
    take: batchSize,
  });

  let deletedCount = 0;
  let failedCount = 0;

  for (const deletion of deletions) {
    try {
      await storageService.deleteObject({
        storageKey: deletion.storageKey,
      });

      await prisma.storageObjectDeletion.deleteMany({
        where: { id: deletion.id },
      });

      deletedCount++;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "UNKNOWN_STORAGE_DELETION_ERROR";

      await prisma.storageObjectDeletion.updateMany({
        where: { id: deletion.id },
        data: {
          status: "FAILED",
          attempts: {
            increment: 1,
          },
          lastError: message.slice(0, 5000),
        },
      });

      failedCount++;

      console.error(
        `[Storage deletion] Failed to delete ${deletion.storageKey}:`,
        error,
      );
    }
  }

  return {
    processedCount: deletions.length,
    deletedCount,
    failedCount,
  };
}
