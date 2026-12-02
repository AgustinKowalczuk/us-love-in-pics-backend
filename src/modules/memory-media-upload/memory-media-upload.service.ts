import { randomUUID } from "node:crypto";

import { prisma } from "../../config/prisma.js";
import { env } from "../../config/env.js";
import { storageService } from "../storage/storage.service.js";
import { lockBoard, validateBoardAccess } from "../memories/memory-access.js";
import { validateMemoryComposition } from "../memories/memory-composition.js";

const MAX_PHOTO_SIZE_BYTES = 5 * 1024 * 1024;
const MAX_GIF_SIZE_BYTES = 10 * 1024 * 1024;
const BOARD_STORAGE_LIMIT_BYTES = 400 * 1024 * 1024;

const ALLOWED_CONTENT_TYPES = {
  PHOTO: {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
  },
  GIF: {
    "image/gif": "gif",
  },
} as const;

interface CreateMemoryMediaUploadData {
  mediaType: "PHOTO" | "GIF";
  contentType: string;
  sizeBytes: number;
  takenAt?: string;
  description?: string;
  position: number;
}

/**
 * Converts a date-only string into a UTC date value.
 */
function toDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/**
 * Validates a date-only string.
 */
function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = toDateOnly(value);

  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/**
 * Validates the declared media type, content type, and file size.
 */
function validateUploadData(data: CreateMemoryMediaUploadData): string {
  if (!Number.isInteger(data.sizeBytes) || data.sizeBytes <= 0) {
    throw new Error("INVALID_MEMORY_MEDIA_SIZE");
  }

  const allowedTypes = ALLOWED_CONTENT_TYPES[data.mediaType] as Record<
    string,
    string
  >;

  const extension = allowedTypes[data.contentType];

  if (!extension) {
    throw new Error("INVALID_MEMORY_MEDIA_CONTENT_TYPE");
  }

  const maxSize =
    data.mediaType === "PHOTO" ? MAX_PHOTO_SIZE_BYTES : MAX_GIF_SIZE_BYTES;

  if (data.sizeBytes > maxSize) {
    throw new Error("MEMORY_MEDIA_SIZE_LIMIT_EXCEEDED");
  }

  if (
    !Number.isInteger(data.position) ||
    data.position < 1 ||
    data.position > 3
  ) {
    throw new Error("INVALID_MEMORY_MEDIA_POSITION");
  }

  if (data.takenAt !== undefined && !isValidDateOnly(data.takenAt)) {
    throw new Error("INVALID_MEMORY_MEDIA_DATE");
  }

  return extension;
}

/**
 * Creates an upload intent and reserves the required board storage.
 */
export async function createMemoryMediaUpload(
  userId: string,
  memoryId: string,
  data: CreateMemoryMediaUploadData,
) {
  const extension = validateUploadData(data);
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + env.R2_PRESIGNED_URL_EXPIRES_IN * 1000,
  );

  const upload = await prisma.$transaction(async (tx) => {
    const memory = await tx.memory.findUnique({
      where: { id: memoryId },
      select: { boardId: true },
    });

    if (!memory) {
      throw new Error("MEMORY_NOT_FOUND");
    }

    await lockBoard(tx, memory.boardId, "UPDATE");
    await validateBoardAccess(tx, userId, memory.boardId);

    const board = await tx.board.findUnique({
      where: { id: memory.boardId },
      select: {
        storageUsedBytes: true,
        storageReservedBytes: true,
      },
    });

    if (!board) {
      throw new Error("BOARD_NOT_FOUND");
    }

    const existingMedia = await tx.memoryMedia.findMany({
      where: { memoryId },
      select: {
        mediaType: true,
        position: true,
      },
    });

    const existingNotes = await tx.memoryNote.count({
      where: { memoryId },
    });

    const pendingUploads = await tx.memoryMediaUpload.findMany({
      where: {
        memoryId,
        status: "PENDING",
        expiresAt: { gt: now },
      },
      select: {
        mediaType: true,
        position: true,
      },
    });

    const positionTaken = [
      ...existingMedia.map((media) => media.position),
      ...pendingUploads.map((pending) => pending.position),
    ].includes(data.position);

    if (positionTaken) {
      throw new Error("MEMORY_MEDIA_POSITION_TAKEN");
    }

    const photoCount =
      existingMedia.filter((media) => media.mediaType === "PHOTO").length +
      pendingUploads.filter((upload) => upload.mediaType === "PHOTO").length +
      (data.mediaType === "PHOTO" ? 1 : 0);

    const gifCount =
      existingMedia.filter((media) => media.mediaType === "GIF").length +
      pendingUploads.filter((upload) => upload.mediaType === "GIF").length +
      (data.mediaType === "GIF" ? 1 : 0);

    validateMemoryComposition({
      photoCount,
      gifCount,
      noteCount: existingNotes,
    });

    const totalReservedBytes =
      board.storageUsedBytes + board.storageReservedBytes;

    if (totalReservedBytes + data.sizeBytes > BOARD_STORAGE_LIMIT_BYTES) {
      throw new Error("BOARD_STORAGE_LIMIT_EXCEEDED");
    }

    await tx.board.update({
      where: { id: memory.boardId },
      data: {
        storageReservedBytes: {
          increment: data.sizeBytes,
        },
      },
    });

    const storageKey = [
      "boards",
      memory.boardId,
      "memories",
      memoryId,
      `${randomUUID()}.${extension}`,
    ].join("/");

    return tx.memoryMediaUpload.create({
      data: {
        memoryId,
        boardId: memory.boardId,
        storageKey,
        mediaType: data.mediaType,
        contentType: data.contentType,
        sizeBytes: data.sizeBytes,
        takenAt: data.takenAt ? toDateOnly(data.takenAt) : null,
        description: data.description?.trim() || null,
        position: data.position,
        expiresAt,
      },
      select: {
        id: true,
        storageKey: true,
        expiresAt: true,
        contentType: true,
      },
    });
  });

  try {
    const uploadUrl = await storageService.createUploadUrl({
      storageKey: upload.storageKey,
      contentType: upload.contentType,
      expiresInSeconds: env.R2_PRESIGNED_URL_EXPIRES_IN,
    });

    return {
      uploadId: upload.id,
      uploadUrl,
      storageKey: upload.storageKey,
      expiresAt: upload.expiresAt,
      headers: {
        "Content-Type": upload.contentType,
      },
    };
  } catch (error) {
    await prisma.$transaction(async (tx) => {
      const currentUpload = await tx.memoryMediaUpload.findUnique({
        where: { id: upload.id },
        select: { boardId: true },
      });

      if (!currentUpload) {
        return;
      }

      await lockBoard(tx, currentUpload.boardId, "UPDATE");

      const pendingUpload = await tx.memoryMediaUpload.findUnique({
        where: { id: upload.id },
        select: {
          boardId: true,
          sizeBytes: true,
          status: true,
        },
      });

      if (!pendingUpload || pendingUpload.status !== "PENDING") {
        return;
      }

      await tx.board.update({
        where: { id: pendingUpload.boardId },
        data: {
          storageReservedBytes: {
            decrement: pendingUpload.sizeBytes,
          },
        },
      });

      await tx.memoryMediaUpload.delete({
        where: { id: upload.id },
      });
    });

    throw error;
  }
}

/**
 * Releases a pending upload reservation and marks the upload as expired.
 */
async function expireMemoryMediaUpload(uploadId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const upload = await tx.memoryMediaUpload.findUnique({
      where: { id: uploadId },
      select: {
        boardId: true,
        sizeBytes: true,
        status: true,
      },
    });

    if (!upload || upload.status !== "PENDING") {
      return;
    }

    await lockBoard(tx, upload.boardId, "UPDATE");

    const currentUpload = await tx.memoryMediaUpload.findUnique({
      where: { id: uploadId },
      select: {
        sizeBytes: true,
        status: true,
      },
    });

    if (!currentUpload || currentUpload.status !== "PENDING") {
      return;
    }

    await tx.board.update({
      where: { id: upload.boardId },
      data: {
        storageReservedBytes: {
          decrement: currentUpload.sizeBytes,
        },
      },
    });

    await tx.memoryMediaUpload.update({
      where: { id: uploadId },
      data: { status: "EXPIRED" },
    });
  });
}

/**
 * Verifies an uploaded object and converts its upload intent into media metadata.
 */
export async function confirmMemoryMediaUpload(
  userId: string,
  uploadId: string,
) {
  const upload = await prisma.$transaction(async (tx) => {
    const currentUpload = await tx.memoryMediaUpload.findUnique({
      where: { id: uploadId },
    });

    if (!currentUpload) {
      throw new Error("MEMORY_MEDIA_UPLOAD_NOT_FOUND");
    }

    await lockBoard(tx, currentUpload.boardId, "UPDATE");
    await validateBoardAccess(tx, userId, currentUpload.boardId);

    const verifiedUpload = await tx.memoryMediaUpload.findUnique({
      where: { id: uploadId },
    });

    if (!verifiedUpload || verifiedUpload.status !== "PENDING") {
      throw new Error("MEMORY_MEDIA_UPLOAD_NOT_PENDING");
    }

    if (verifiedUpload.expiresAt <= new Date()) {
      throw new Error("MEMORY_MEDIA_UPLOAD_EXPIRED");
    }

    return verifiedUpload;
  });

  const metadata = await storageService.getObjectMetadata({
    storageKey: upload.storageKey,
  });

  const isValidObject =
    metadata.contentLength === upload.sizeBytes &&
    metadata.contentType === upload.contentType;

  if (!isValidObject) {
    await expireMemoryMediaUpload(uploadId);

    try {
      await storageService.deleteObject({
        storageKey: upload.storageKey,
      });
    } catch {
      // Invalid objects are cleaned up by the storage expiration process.
    }

    throw new Error("MEMORY_MEDIA_UPLOAD_INVALID_OBJECT");
  }

  return prisma.$transaction(async (tx) => {
    await lockBoard(tx, upload.boardId, "UPDATE");
    await validateBoardAccess(tx, userId, upload.boardId);

    const currentUpload = await tx.memoryMediaUpload.findUnique({
      where: { id: uploadId },
    });

    if (!currentUpload || currentUpload.status !== "PENDING") {
      throw new Error("MEMORY_MEDIA_UPLOAD_NOT_PENDING");
    }

    if (currentUpload.expiresAt <= new Date()) {
      throw new Error("MEMORY_MEDIA_UPLOAD_EXPIRED");
    }

    const memory = await tx.memory.findUnique({
      where: { id: currentUpload.memoryId },
      select: { boardId: true },
    });

    if (!memory || memory.boardId !== currentUpload.boardId) {
      throw new Error("MEMORY_NOT_FOUND");
    }

    const existingMedia = await tx.memoryMedia.findMany({
      where: { memoryId: currentUpload.memoryId },
      select: {
        mediaType: true,
        position: true,
      },
    });

    const existingNotes = await tx.memoryNote.count({
      where: { memoryId: currentUpload.memoryId },
    });

    const otherPendingUploads = await tx.memoryMediaUpload.findMany({
      where: {
        memoryId: currentUpload.memoryId,
        status: "PENDING",
        expiresAt: { gt: new Date() },
        id: { not: uploadId },
      },
      select: {
        mediaType: true,
        position: true,
      },
    });

    const positionTaken = [
      ...existingMedia.map((media) => media.position),
      ...otherPendingUploads.map((pending) => pending.position),
    ].includes(currentUpload.position);

    if (positionTaken) {
      throw new Error("MEMORY_MEDIA_POSITION_TAKEN");
    }

    const photoCount =
      existingMedia.filter((media) => media.mediaType === "PHOTO").length +
      otherPendingUploads.filter((pending) => pending.mediaType === "PHOTO")
        .length +
      (currentUpload.mediaType === "PHOTO" ? 1 : 0);

    const gifCount =
      existingMedia.filter((media) => media.mediaType === "GIF").length +
      otherPendingUploads.filter((pending) => pending.mediaType === "GIF")
        .length +
      (currentUpload.mediaType === "GIF" ? 1 : 0);

    validateMemoryComposition({
      photoCount,
      gifCount,
      noteCount: existingNotes,
    });

    const media = await tx.memoryMedia.create({
      data: {
        memoryId: currentUpload.memoryId,
        mediaType: currentUpload.mediaType,
        storageKey: currentUpload.storageKey,
        sizeBytes: currentUpload.sizeBytes,
        takenAt: currentUpload.takenAt,
        description: currentUpload.description,
        position: currentUpload.position,
      },
    });

    await tx.board.update({
      where: { id: currentUpload.boardId },
      data: {
        storageUsedBytes: {
          increment: currentUpload.sizeBytes,
        },
        storageReservedBytes: {
          decrement: currentUpload.sizeBytes,
        },
      },
    });

    await tx.memoryMediaUpload.update({
      where: { id: uploadId },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
      },
    });

    return media;
  });
}

/**
 * Expires pending uploads and removes their unconfirmed storage objects.
 */
export async function expirePendingMemoryMediaUploads(batchSize = 50) {
  const now = new Date();

  const uploads = await prisma.memoryMediaUpload.findMany({
    where: {
      OR: [
        {
          status: "PENDING",
          expiresAt: { lte: now },
        },
        {
          status: "EXPIRED",
        },
      ],
    },
    select: {
      id: true,
      boardId: true,
      storageKey: true,
    },
    orderBy: {
      expiresAt: "asc",
    },
    take: batchSize,
  });

  let expiredCount = 0;
  let deletedObjectCount = 0;
  let cleanupPendingCount = 0;

  for (const upload of uploads) {
    const shouldCleanup = await prisma.$transaction(async (tx) => {
      await lockBoard(tx, upload.boardId, "UPDATE");

      const currentUpload = await tx.memoryMediaUpload.findUnique({
        where: { id: upload.id },
        select: {
          sizeBytes: true,
          status: true,
          expiresAt: true,
        },
      });

      if (!currentUpload) {
        return false;
      }

      if (currentUpload.status === "EXPIRED") {
        return true;
      }

      if (
        currentUpload.status !== "PENDING" ||
        currentUpload.expiresAt > new Date()
      ) {
        return false;
      }

      await tx.board.update({
        where: { id: upload.boardId },
        data: {
          storageReservedBytes: {
            decrement: currentUpload.sizeBytes,
          },
        },
      });

      await tx.memoryMediaUpload.update({
        where: { id: upload.id },
        data: {
          status: "EXPIRED",
        },
      });

      return true;
    });

    if (!shouldCleanup) {
      continue;
    }

    try {
      await storageService.deleteObject({
        storageKey: upload.storageKey,
      });

      await prisma.memoryMediaUpload.deleteMany({
        where: {
          id: upload.id,
          status: "EXPIRED",
        },
      });

      expiredCount++;
      deletedObjectCount++;
    } catch {
      cleanupPendingCount++;
    }
  }

  return {
    processedCount: uploads.length,
    expiredCount,
    deletedObjectCount,
    cleanupPendingCount,
  };
}
