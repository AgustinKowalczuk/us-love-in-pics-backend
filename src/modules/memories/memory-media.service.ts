import { env } from "../../config/env.js";
import { storageService } from "../storage/storage.service.js";
import { prisma } from "../../config/prisma.js";
import { lockBoard, validateBoardAccess } from "./memory-access.js";
import { validateMemoryComposition } from "./memory-composition.js";

interface CreateMemoryMediaData {
  mediaType: "PHOTO" | "GIF";
  storageKey: string;
  takenAt?: string;
  description?: string;
  position: number;
}

interface UpdateMemoryMediaData {
  takenAt?: string | null;
  description?: string | null;
  position?: number;
}

/**
 * Checks whether a Prisma error represents a unique constraint violation.
 */
function isPrismaUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

/**
 * Retrieves a media record and its associated board ID.
 */
async function getMemoryMediaContext(mediaId: string) {
  const media = await prisma.memoryMedia.findUnique({
    where: { id: mediaId },
    select: {
      id: true,
      memory: {
        select: {
          id: true,
          boardId: true,
        },
      },
    },
  });

  if (!media) {
    throw new Error("MEMORY_MEDIA_NOT_FOUND");
  }

  return media.memory;
}

/**
 * Validates media metadata before creating or updating a record.
 */
function validateMediaData(
  mediaType: "PHOTO" | "GIF",
  data: {
    takenAt?: string | null;
    description?: string | null;
  },
): void {
  if (data.takenAt !== undefined && data.takenAt !== null) {
    const date = new Date(`${data.takenAt}T00:00:00.000Z`);

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(data.takenAt) ||
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== data.takenAt
    ) {
      throw new Error("INVALID_MEMORY_MEDIA_DATE");
    }
  }
}

/**
 * Creates media metadata after validating board access and pin composition.
 */
export async function createMemoryMedia(
  userId: string,
  memoryId: string,
  data: CreateMemoryMediaData,
) {
  if (
    !Number.isInteger(data.position) ||
    data.position < 1 ||
    data.position > 3
  ) {
    throw new Error("INVALID_MEMORY_MEDIA_POSITION");
  }

  if (!data.storageKey.trim()) {
    throw new Error("INVALID_MEMORY_MEDIA_STORAGE_KEY");
  }

  validateMediaData(data.mediaType, data);

  const memory = await prisma.memory.findUnique({
    where: { id: memoryId },
    select: { id: true, boardId: true },
  });

  if (!memory) {
    throw new Error("MEMORY_NOT_FOUND");
  }

  try {
    return await prisma.$transaction(async (tx) => {
      await lockBoard(tx, memory.boardId, "UPDATE");
      await validateBoardAccess(tx, userId, memory.boardId);

      const existingMemory = await tx.memory.findUnique({
        where: { id: memoryId },
        select: { id: true },
      });

      if (!existingMemory) {
        throw new Error("MEMORY_NOT_FOUND");
      }

      const [media, noteCount] = await Promise.all([
        tx.memoryMedia.findMany({
          where: { memoryId },
          select: { mediaType: true },
        }),
        tx.memoryNote.count({
          where: { memoryId },
        }),
      ]);

      const photoCount = media.filter(
        (item) => item.mediaType === "PHOTO",
      ).length;

      const gifCount = media.filter((item) => item.mediaType === "GIF").length;

      validateMemoryComposition({
        photoCount: photoCount + (data.mediaType === "PHOTO" ? 1 : 0),
        gifCount: gifCount + (data.mediaType === "GIF" ? 1 : 0),
        noteCount,
      });

      return tx.memoryMedia.create({
        data: {
          memoryId,
          mediaType: data.mediaType,
          storageKey: data.storageKey,
          takenAt: data.takenAt
            ? new Date(`${data.takenAt}T00:00:00.000Z`)
            : null,
          description: data.description?.trim() || null,
          position: data.position,
        },
      });
    });
  } catch (error) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new Error("MEMORY_MEDIA_POSITION_TAKEN");
    }

    throw error;
  }
}

/**
 * Retrieves all media records belonging to a memory pin.
 */
export async function getMemoryMedia(userId: string, memoryId: string) {
  return prisma.$transaction(async (tx) => {
    const memory = await tx.memory.findUnique({
      where: { id: memoryId },
      select: { boardId: true },
    });

    if (!memory) {
      throw new Error("MEMORY_NOT_FOUND");
    }

    await lockBoard(tx, memory.boardId, "SHARE");
    await validateBoardAccess(tx, userId, memory.boardId);

    const existingMemory = await tx.memory.findUnique({
      where: { id: memoryId },
      select: { id: true },
    });

    if (!existingMemory) {
      throw new Error("MEMORY_NOT_FOUND");
    }

    return tx.memoryMedia.findMany({
      where: {
        memoryId,
        deletionStatus: null,
      },
      orderBy: { position: "asc" },
    });
  });
}

/**
 * Updates media metadata after validating board access.
 */
export async function updateMemoryMedia(
  userId: string,
  mediaId: string,
  data: UpdateMemoryMediaData,
) {
  if (
    data.position !== undefined &&
    (!Number.isInteger(data.position) || data.position < 1 || data.position > 3)
  ) {
    throw new Error("INVALID_MEMORY_MEDIA_POSITION");
  }

  const memory = await getMemoryMediaContext(mediaId);

  try {
    return await prisma.$transaction(async (tx) => {
      await lockBoard(tx, memory.boardId, "UPDATE");
      await validateBoardAccess(tx, userId, memory.boardId);

      const existingMedia = await tx.memoryMedia.findUnique({
        where: { id: mediaId },
        select: {
          id: true,
          mediaType: true,
          takenAt: true,
          description: true,
          deletionStatus: true,
        },
      });

      if (!existingMedia) {
        throw new Error("MEMORY_MEDIA_NOT_FOUND");
      }

      if (existingMedia.deletionStatus !== null) {
        throw new Error("MEMORY_MEDIA_PENDING_DELETION");
      }

      const nextTakenAt =
        data.takenAt !== undefined
          ? data.takenAt
          : (existingMedia.takenAt?.toISOString().slice(0, 10) ?? null);

      const nextDescription =
        data.description !== undefined
          ? data.description
          : existingMedia.description;

      validateMediaData(existingMedia.mediaType, {
        takenAt: nextTakenAt,
        description: nextDescription,
      });

      return tx.memoryMedia.update({
        where: { id: mediaId },
        data: {
          ...(data.takenAt !== undefined && {
            takenAt: data.takenAt
              ? new Date(`${data.takenAt}T00:00:00.000Z`)
              : null,
          }),
          ...(data.description !== undefined && {
            description: data.description?.trim() || null,
          }),
          ...(data.position !== undefined && {
            position: data.position,
          }),
        },
      });
    });
  } catch (error) {
    if (isPrismaUniqueConstraintError(error)) {
      throw new Error("MEMORY_MEDIA_POSITION_TAKEN");
    }

    throw error;
  }
}

/**
 * Processes a pending media deletion outside the database transaction.
 */
async function processMemoryMediaDeletion(mediaId: string) {
  const media = await prisma.memoryMedia.findUnique({
    where: { id: mediaId },
    select: {
      id: true,
      storageKey: true,
      sizeBytes: true,
      deletionStatus: true,
      memory: {
        select: {
          boardId: true,
        },
      },
    },
  });

  if (!media || !media.deletionStatus) {
    return null;
  }

  try {
    await storageService.deleteObject({
      storageKey: media.storageKey,
    });
  } catch (error) {
    await prisma.memoryMedia.updateMany({
      where: {
        id: mediaId,
        deletionStatus: {
          in: ["PENDING", "FAILED"],
        },
      },
      data: {
        deletionStatus: "FAILED",
      },
    });

    throw error;
  }

  return prisma.$transaction(async (tx) => {
    await lockBoard(tx, media.memory.boardId, "UPDATE");

    const existingMedia = await tx.memoryMedia.findUnique({
      where: { id: mediaId },
    });

    if (!existingMedia || !existingMedia.deletionStatus) {
      return null;
    }

    const deletedMedia = await tx.memoryMedia.delete({
      where: { id: mediaId },
    });

    await tx.board.update({
      where: { id: media.memory.boardId },
      data: {
        storageUsedBytes: {
          decrement: existingMedia.sizeBytes,
        },
      },
    });

    return deletedMedia;
  });
}

/**
 * Marks media for deletion and processes the storage object.
 */
export async function deleteMemoryMedia(userId: string, mediaId: string) {
  const memory = await getMemoryMediaContext(mediaId);

  await prisma.$transaction(async (tx) => {
    await lockBoard(tx, memory.boardId, "UPDATE");
    await validateBoardAccess(tx, userId, memory.boardId);

    const existingMedia = await tx.memoryMedia.findUnique({
      where: { id: mediaId },
      select: {
        id: true,
        memory: {
          select: {
            boardId: true,
          },
        },
      },
    });

    if (!existingMedia || existingMedia.memory.boardId !== memory.boardId) {
      throw new Error("MEMORY_MEDIA_NOT_FOUND");
    }

    await tx.memoryMedia.update({
      where: { id: mediaId },
      data: {
        deletionStatus: "PENDING",
        deletionRequestedAt: new Date(),
      },
    });
  });

  return processMemoryMediaDeletion(mediaId);
}

/**
 * Retries pending and failed media deletions in batches.
 */
export async function processPendingMemoryMediaDeletions(batchSize = 50) {
  const pendingMedia = await prisma.memoryMedia.findMany({
    where: {
      deletionStatus: {
        in: ["PENDING", "FAILED"],
      },
    },
    select: {
      id: true,
    },
    orderBy: {
      deletionRequestedAt: "asc",
    },
    take: batchSize,
  });

  let deletedCount = 0;

  for (const media of pendingMedia) {
    try {
      const deleted = await processMemoryMediaDeletion(media.id);

      if (deleted) {
        deletedCount++;
      }
    } catch {
      // Keep failed deletions available for the next retry.
    }
  }

  return {
    processed: pendingMedia.length,
    deleted: deletedCount,
  };
}

/**
 * Generates a temporary download URL after validating board access.
 */
export async function getMemoryMediaDownloadUrl(
  userId: string,
  mediaId: string,
) {
  return prisma.$transaction(async (tx) => {
    const media = await tx.memoryMedia.findUnique({
      where: { id: mediaId },
      select: {
        storageKey: true,
        deletionStatus: true,
        memory: {
          select: {
            boardId: true,
          },
        },
      },
    });

    if (!media) {
      throw new Error("MEMORY_MEDIA_NOT_FOUND");
    }

    await lockBoard(tx, media.memory.boardId, "SHARE");
    await validateBoardAccess(tx, userId, media.memory.boardId);

    if (media.deletionStatus !== null) {
      throw new Error("MEMORY_MEDIA_PENDING_DELETION");
    }

    const expiresInSeconds = env.R2_PRESIGNED_URL_EXPIRES_IN;

    const downloadUrl = await storageService.createDownloadUrl({
      storageKey: media.storageKey,
      expiresInSeconds,
    });

    return {
      downloadUrl,
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    };
  });
}
