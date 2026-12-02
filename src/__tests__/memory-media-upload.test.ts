
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "../config/prisma.js";

const storageMocks = vi.hoisted(() => ({
  createUploadUrl: vi.fn(),
  getObjectMetadata: vi.fn(),
  deleteObject: vi.fn(),
}));

vi.mock("../modules/storage/storage.service.js", () => ({
  storageService: storageMocks,
}));

import {
  createMemoryMediaUpload,
  confirmMemoryMediaUpload,
  expirePendingMemoryMediaUploads,
} from "../modules/memory-media-upload/memory-media-upload.service.js";

const DEFAULT_MEMORY_DATE = "2026-01-15";
const PHOTO_SIZE_BYTES = 1024 * 1024;

/**
 * Cleans database tables before each test.
 */
async function cleanDatabase() {
  await prisma.memoryMediaUpload.deleteMany();
  await prisma.memoryNote.deleteMany();
  await prisma.memoryMedia.deleteMany();
  await prisma.memory.deleteMany();
  await prisma.boardMember.deleteMany();
  await prisma.board.deleteMany();
  await prisma.invitation.deleteMany();
  await prisma.emailVerificationToken.deleteMany();
  await prisma.user.deleteMany();
}

/**
 * Creates a registered user.
 */
async function createUser(name: string, email: string) {
  return prisma.user.create({
    data: {
      name,
      email,
      passwordHash: "test-password-hash",
      emailVerifiedAt: new Date(),
    },
  });
}

/**
 * Creates an active board with an owner and a partner.
 */
async function createBoardWithMembers(ownerId: string, partnerId: string) {
  return prisma.board.create({
    data: {
      name: "Agustin&Mayra",
      status: "ACTIVE",
      members: {
        create: [
          {
            userId: ownerId,
            role: "OWNER",
            status: "ACTIVE",
          },
          {
            userId: partnerId,
            role: "PARTNER",
            status: "ACTIVE",
          },
        ],
      },
    },
  });
}

/**
 * Creates a memory pin directly in the database.
 */
async function createMemoryRecord(boardId: string, authorId: string) {
  return prisma.memory.create({
    data: {
      boardId,
      authorId,
      position: 1,
      memoryDate: new Date(`${DEFAULT_MEMORY_DATE}T00:00:00.000Z`),
    },
  });
}

/**
 * Creates a valid pending photo upload.
 */
async function createUpload(
  userId: string,
  memoryId: string,
  overrides: Partial<{
    mediaType: "PHOTO" | "GIF";
    contentType: string;
    sizeBytes: number;
    takenAt: string;
    description: string;
    position: number;
  }> = {},
) {
  return createMemoryMediaUpload(userId, memoryId, {
    mediaType: "PHOTO",
    contentType: "image/jpeg",
    sizeBytes: PHOTO_SIZE_BYTES,
    position: 1,
    ...overrides,
  });
}

/**
 * Creates the users, board, and memory required by upload tests.
 */
async function createTestContext() {
  const owner = await createUser("Agustin", "agustin@example.com");
  const partner = await createUser("Mayra", "mayra@example.com");
  const board = await createBoardWithMembers(owner.id, partner.id);
  const memory = await createMemoryRecord(board.id, owner.id);

  return { owner, partner, board, memory };
}

beforeEach(async () => {
  await cleanDatabase();

  vi.resetAllMocks();

  storageMocks.createUploadUrl.mockResolvedValue(
    "https://example.com/presigned-upload",
  );

  storageMocks.getObjectMetadata.mockResolvedValue({
    contentLength: PHOTO_SIZE_BYTES,
    contentType: "image/jpeg",
  });

  storageMocks.deleteObject.mockResolvedValue(undefined);
});

describe("MemoryMediaUpload service - createMemoryMediaUpload()", () => {
  it("creates an upload intent and reserves board storage", async () => {
    const { owner, board, memory } = await createTestContext();

    const result = await createUpload(owner.id, memory.id, {
      takenAt: "2026-05-20",
      description: "Our first trip",
    });

    const upload = await prisma.memoryMediaUpload.findUniqueOrThrow({
      where: { id: result.uploadId },
    });

    const updatedBoard = await prisma.board.findUniqueOrThrow({
      where: { id: board.id },
    });

    expect(result.uploadUrl).toBe("https://example.com/presigned-upload");
    expect(result.storageKey).toBe(upload.storageKey);
    expect(result.headers["Content-Type"]).toBe("image/jpeg");

    expect(upload.memoryId).toBe(memory.id);
    expect(upload.boardId).toBe(board.id);
    expect(upload.mediaType).toBe("PHOTO");
    expect(upload.contentType).toBe("image/jpeg");
    expect(upload.sizeBytes).toBe(PHOTO_SIZE_BYTES);
    expect(upload.takenAt?.toISOString()).toContain("2026-05-20");
    expect(upload.description).toBe("Our first trip");
    expect(upload.status).toBe("PENDING");

    expect(updatedBoard.storageReservedBytes).toBe(PHOTO_SIZE_BYTES);
    expect(updatedBoard.storageUsedBytes).toBe(0);

    expect(storageMocks.createUploadUrl).toHaveBeenCalledOnce();
  });

  it("allows the partner to create an upload", async () => {
    const { partner, memory } = await createTestContext();

    const result = await createUpload(partner.id, memory.id);

    expect(result.uploadId).toBeDefined();
  });

  it("rejects users who are not active board members", async () => {
    const { memory } = await createTestContext();
    const outsider = await createUser("Lucas", "lucas@example.com");

    await expect(
      createUpload(outsider.id, memory.id),
    ).rejects.toThrow("NOT_BOARD_MEMBER");
  });

  it("throws an error when the memory does not exist", async () => {
    const owner = await createUser("Agustin", "agustin@example.com");

    await expect(
      createUpload(owner.id, randomUUID()),
    ).rejects.toThrow("MEMORY_NOT_FOUND");
  });

  it.each([0, -1, 1.5, NaN])(
    "rejects invalid file sizes (%s)",
    async (sizeBytes) => {
      const { owner, memory } = await createTestContext();

      await expect(
        createUpload(owner.id, memory.id, { sizeBytes }),
      ).rejects.toThrow("INVALID_MEMORY_MEDIA_SIZE");
    },
  );

  it("rejects photos larger than 5 MB", async () => {
    const { owner, memory } = await createTestContext();

    await expect(
      createUpload(owner.id, memory.id, {
        sizeBytes: 5 * 1024 * 1024 + 1,
      }),
    ).rejects.toThrow("MEMORY_MEDIA_SIZE_LIMIT_EXCEEDED");
  });

  it("rejects GIF files larger than 10 MB", async () => {
    const { owner, memory } = await createTestContext();

    await expect(
      createUpload(owner.id, memory.id, {
        mediaType: "GIF",
        contentType: "image/gif",
        sizeBytes: 10 * 1024 * 1024 + 1,
      }),
    ).rejects.toThrow("MEMORY_MEDIA_SIZE_LIMIT_EXCEEDED");
  });

  it("rejects unsupported content types", async () => {
    const { owner, memory } = await createTestContext();

    await expect(
      createUpload(owner.id, memory.id, {
        contentType: "image/svg+xml",
      }),
    ).rejects.toThrow("INVALID_MEMORY_MEDIA_CONTENT_TYPE");
  });

  it("rejects invalid positions", async () => {
    const { owner, memory } = await createTestContext();

    for (const position of [0, 4, -1, 1.5]) {
      await expect(
        createUpload(owner.id, memory.id, { position }),
      ).rejects.toThrow("INVALID_MEMORY_MEDIA_POSITION");
    }
  });

  it("rejects invalid date-only values", async () => {
    const { owner, memory } = await createTestContext();

    await expect(
      createUpload(owner.id, memory.id, {
        takenAt: "2026-02-30",
      }),
    ).rejects.toThrow("INVALID_MEMORY_MEDIA_DATE");
  });

  it("rejects a position already occupied by existing media", async () => {
    const { owner, memory } = await createTestContext();

    await prisma.memoryMedia.create({
      data: {
        memoryId: memory.id,
        mediaType: "PHOTO",
        storageKey: "photos/existing.jpg",
        position: 1,
      },
    });

    await expect(
      createUpload(owner.id, memory.id),
    ).rejects.toThrow("MEMORY_MEDIA_POSITION_TAKEN");
  });

  it("rejects a position reserved by another pending upload", async () => {
    const { owner, memory } = await createTestContext();

    await createUpload(owner.id, memory.id);

    await expect(
      createUpload(owner.id, memory.id),
    ).rejects.toThrow("MEMORY_MEDIA_POSITION_TAKEN");
  });

  it("rejects uploads that exceed the board storage limit", async () => {
    const { owner, board, memory } = await createTestContext();

    await prisma.board.update({
      where: { id: board.id },
      data: {
        storageUsedBytes: 400 * 1024 * 1024 - PHOTO_SIZE_BYTES + 1,
      },
    });

    await expect(
      createUpload(owner.id, memory.id),
    ).rejects.toThrow("BOARD_STORAGE_LIMIT_EXCEEDED");
  });

  it("releases the reservation when presigned URL creation fails", async () => {
    const { owner, board, memory } = await createTestContext();

    storageMocks.createUploadUrl.mockRejectedValueOnce(
      new Error("R2 unavailable"),
    );

    await expect(
      createUpload(owner.id, memory.id),
    ).rejects.toThrow("R2 unavailable");

    const updatedBoard = await prisma.board.findUniqueOrThrow({
      where: { id: board.id },
    });

    const uploads = await prisma.memoryMediaUpload.findMany({
      where: { boardId: board.id },
    });

    expect(updatedBoard.storageReservedBytes).toBe(0);
    expect(uploads).toHaveLength(0);
  });
});

describe("MemoryMediaUpload service - confirmMemoryMediaUpload()", () => {
  it("confirms an upload and converts it into memory media", async () => {
    const { owner, board, memory } = await createTestContext();

    const uploadResult = await createUpload(owner.id, memory.id);

    const result = await confirmMemoryMediaUpload(
      owner.id,
      uploadResult.uploadId,
    );

    const upload = await prisma.memoryMediaUpload.findUniqueOrThrow({
      where: { id: uploadResult.uploadId },
    });

    const updatedBoard = await prisma.board.findUniqueOrThrow({
      where: { id: board.id },
    });

    expect(result.memoryId).toBe(memory.id);
    expect(result.storageKey).toBe(uploadResult.storageKey);
    expect(result.sizeBytes).toBe(PHOTO_SIZE_BYTES);

    expect(upload.status).toBe("COMPLETED");
    expect(upload.completedAt).not.toBeNull();

    expect(updatedBoard.storageUsedBytes).toBe(PHOTO_SIZE_BYTES);
    expect(updatedBoard.storageReservedBytes).toBe(0);

    expect(storageMocks.getObjectMetadata).toHaveBeenCalledOnce();
  });

  it("rejects an upload with mismatched object metadata", async () => {
    const { owner, board, memory } = await createTestContext();

    const uploadResult = await createUpload(owner.id, memory.id);

    storageMocks.getObjectMetadata.mockResolvedValueOnce({
      contentLength: PHOTO_SIZE_BYTES - 1,
      contentType: "image/jpeg",
    });

    await expect(
      confirmMemoryMediaUpload(owner.id, uploadResult.uploadId),
    ).rejects.toThrow("MEMORY_MEDIA_UPLOAD_INVALID_OBJECT");

    const upload = await prisma.memoryMediaUpload.findUniqueOrThrow({
      where: { id: uploadResult.uploadId },
    });

    const updatedBoard = await prisma.board.findUniqueOrThrow({
      where: { id: board.id },
    });

    expect(upload.status).toBe("EXPIRED");
    expect(updatedBoard.storageReservedBytes).toBe(0);
    expect(storageMocks.deleteObject).toHaveBeenCalledOnce();
  });

  it("rejects an upload with a mismatched content type", async () => {
    const { owner, memory } = await createTestContext();

    const uploadResult = await createUpload(owner.id, memory.id);

    storageMocks.getObjectMetadata.mockResolvedValueOnce({
      contentLength: PHOTO_SIZE_BYTES,
      contentType: "image/png",
    });

    await expect(
      confirmMemoryMediaUpload(owner.id, uploadResult.uploadId),
    ).rejects.toThrow("MEMORY_MEDIA_UPLOAD_INVALID_OBJECT");
  });

  it("rejects an upload that does not exist", async () => {
    const { owner } = await createTestContext();

    await expect(
      confirmMemoryMediaUpload(owner.id, randomUUID()),
    ).rejects.toThrow("MEMORY_MEDIA_UPLOAD_NOT_FOUND");
  });

  it("rejects an upload that has already been completed", async () => {
    const { owner, memory } = await createTestContext();

    const uploadResult = await createUpload(owner.id, memory.id);

    await confirmMemoryMediaUpload(owner.id, uploadResult.uploadId);

    await expect(
      confirmMemoryMediaUpload(owner.id, uploadResult.uploadId),
    ).rejects.toThrow("MEMORY_MEDIA_UPLOAD_NOT_PENDING");
  });

  it("rejects an upload belonging to another user", async () => {
    const { owner, memory } = await createTestContext();
    const outsider = await createUser("Lucas", "lucas@example.com");

    const uploadResult = await createUpload(owner.id, memory.id);

    await expect(
      confirmMemoryMediaUpload(outsider.id, uploadResult.uploadId),
    ).rejects.toThrow("NOT_BOARD_MEMBER");
  });

  it("does not confirm an upload when the pin composition is invalid", async () => {
    const { owner, memory } = await createTestContext();

    const uploadResult = await createUpload(owner.id, memory.id);

    await prisma.memoryNote.createMany({
      data: [
        { memoryId: memory.id, text: "First note", position: 1 },
        { memoryId: memory.id, text: "Second note", position: 2 },
      ],
    });

    await expect(
      confirmMemoryMediaUpload(owner.id, uploadResult.uploadId),
    ).rejects.toThrow("MEMORY_COMPOSITION_INVALID");

    const upload = await prisma.memoryMediaUpload.findUniqueOrThrow({
      where: { id: uploadResult.uploadId },
    });

    expect(upload.status).toBe("PENDING");
  });
});

describe("MemoryMediaUpload service - expirePendingMemoryMediaUploads()", () => {
  it("expires pending uploads and releases reserved storage", async () => {
    const { owner, board, memory } = await createTestContext();

    const uploadResult = await createUpload(owner.id, memory.id);

    await prisma.memoryMediaUpload.update({
      where: { id: uploadResult.uploadId },
      data: {
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const result = await expirePendingMemoryMediaUploads();

    const updatedBoard = await prisma.board.findUniqueOrThrow({
      where: { id: board.id },
    });

    const upload = await prisma.memoryMediaUpload.findUnique({
      where: { id: uploadResult.uploadId },
    });

    expect(result.processedCount).toBe(1);
    expect(result.expiredCount).toBe(1);
    expect(result.deletedObjectCount).toBe(1);
    expect(result.cleanupPendingCount).toBe(0);

    expect(updatedBoard.storageReservedBytes).toBe(0);
    expect(upload).toBeNull();

    expect(storageMocks.deleteObject).toHaveBeenCalledOnce();
  });

  it("retries deleting an object when a previous cleanup failed", async () => {
    const { owner, board, memory } = await createTestContext();

    const uploadResult = await createUpload(owner.id, memory.id);

    await prisma.memoryMediaUpload.update({
      where: { id: uploadResult.uploadId },
      data: {
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    storageMocks.deleteObject.mockRejectedValueOnce(
      new Error("R2 unavailable"),
    );

    const firstResult = await expirePendingMemoryMediaUploads();

    expect(firstResult.cleanupPendingCount).toBe(1);

    const expiredUpload = await prisma.memoryMediaUpload.findUniqueOrThrow({
      where: { id: uploadResult.uploadId },
    });

    expect(expiredUpload.status).toBe("EXPIRED");

    const boardAfterFirstAttempt = await prisma.board.findUniqueOrThrow({
      where: { id: board.id },
    });

    expect(boardAfterFirstAttempt.storageReservedBytes).toBe(0);

    const secondResult = await expirePendingMemoryMediaUploads();

    const deletedUpload = await prisma.memoryMediaUpload.findUnique({
      where: { id: uploadResult.uploadId },
    });

    expect(secondResult.deletedObjectCount).toBe(1);
    expect(secondResult.cleanupPendingCount).toBe(0);
    expect(deletedUpload).toBeNull();

    expect(storageMocks.deleteObject).toHaveBeenCalledTimes(2);
  });

  it("does not expire uploads that have not reached their expiration time", async () => {
    const { owner, board, memory } = await createTestContext();

    const uploadResult = await createUpload(owner.id, memory.id);

    const result = await expirePendingMemoryMediaUploads();

    const upload = await prisma.memoryMediaUpload.findUniqueOrThrow({
      where: { id: uploadResult.uploadId },
    });

    const updatedBoard = await prisma.board.findUniqueOrThrow({
      where: { id: board.id },
    });

    expect(result.processedCount).toBe(0);
    expect(upload.status).toBe("PENDING");
    expect(updatedBoard.storageReservedBytes).toBe(PHOTO_SIZE_BYTES);

    expect(storageMocks.deleteObject).not.toHaveBeenCalled();
  });
});
