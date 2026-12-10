import { expirePendingMemoryMediaUploads } from "../modules/memory-media-upload/memory-media-upload.service.js";
import { processPendingMemoryMediaDeletions } from "../modules/memories/memory-media.service.js";
import { processPendingStorageObjectDeletions } from "../modules/storage/storage-object-deletion.service.js";

const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 50;

/**
 * Runs a cleanup task and logs its result without interrupting other tasks.
 */
async function runCleanupTask(
  name: string,
  task: () => Promise<unknown>,
): Promise<void> {
  try {
    const result = await task();
    console.info(`[Storage cleanup] ${name} completed`, result);
  } catch (error) {
    console.error(`[Storage cleanup] ${name} failed:`, error);
  }
}

/**
 * Starts periodic storage cleanup and returns a graceful stop function.
 */
export function startStorageCleanupJob(): () => Promise<void> {
  let currentRun: Promise<void> | null = null;
  let isStopped = false;

  const run = (): Promise<void> => {
    if (isStopped) {
      return Promise.resolve();
    }

    if (currentRun) {
      return currentRun;
    }

    currentRun = (async () => {
      await runCleanupTask("Expired uploads", () =>
        expirePendingMemoryMediaUploads(CLEANUP_BATCH_SIZE),
      );

      await runCleanupTask("Pending media deletions", () =>
        processPendingMemoryMediaDeletions(CLEANUP_BATCH_SIZE),
      );

      await runCleanupTask("Pending storage object deletions", () =>
        processPendingStorageObjectDeletions(CLEANUP_BATCH_SIZE),
      );
    })().finally(() => {
      currentRun = null;
    });

    return currentRun;
  };

  const interval = setInterval(() => {
    void run();
  }, CLEANUP_INTERVAL_MS);

  // Run once when the server starts.
  void run();

  return async () => {
    isStopped = true;
    clearInterval(interval);

    if (currentRun) {
      await currentRun;
    }
  };
}
