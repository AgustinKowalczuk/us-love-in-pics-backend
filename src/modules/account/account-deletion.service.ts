import argon2 from "argon2";

import { prisma } from "../../config/prisma.js";
import type { DeleteAccountInput } from "../../schemas/account-deletion.schema.js";

const STORAGE_DELETION_GRACE_PERIOD_MS = 15 * 60 * 1000;

/**
 * Deletes the account, its boards and queues associated storage objects for deletion.
 */
export async function deleteAccount(userId: string, input: DeleteAccountInput) {
  return prisma.$transaction(
    async (tx) => {
      // Serialize account deletion with board creation and other account operations.
      const lockedUsers = await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM users
        WHERE id = ${userId}::uuid
        FOR UPDATE
      `;

      if (lockedUsers.length === 0) {
        throw new Error("USER_NOT_FOUND");
      }

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { passwordHash: true },
      });

      if (!user) {
        throw new Error("USER_NOT_FOUND");
      }

      const isPasswordValid = await argon2.verify(
        user.passwordHash,
        input.currentPassword,
      );

      if (!isPasswordValid) {
        throw new Error("INVALID_CURRENT_PASSWORD");
      }

      const [memberships, authoredMemories, invitations] = await Promise.all([
        tx.boardMember.findMany({
          where: { userId },
          select: { boardId: true },
        }),
        tx.memory.findMany({
          where: { authorId: userId },
          select: { boardId: true },
        }),
        tx.invitation.findMany({
          where: {
            OR: [{ senderId: userId }, { recipientId: userId }],
          },
          select: {
            id: true,
            board: {
              select: { id: true },
            },
          },
        }),
      ]);

      const boardIds = [
        ...new Set([
          ...memberships.map((membership) => membership.boardId),
          ...authoredMemories.map((memory) => memory.boardId),
          ...invitations.flatMap((invitation) =>
            invitation.board ? [invitation.board.id] : [],
          ),
        ]),
      ].sort();

      // Lock boards in a consistent order to coordinate with memory operations.
      if (boardIds.length > 0) {
        await tx.$queryRaw`
          SELECT id
          FROM boards
          WHERE id = ANY(${boardIds}::uuid[])
          ORDER BY id
          FOR UPDATE
        `;
      }

      const memories = await tx.memory.findMany({
        where: {
          OR: [
            ...(boardIds.length > 0 ? [{ boardId: { in: boardIds } }] : []),
            { authorId: userId },
          ],
        },
        select: {
          id: true,
          media: {
            select: {
              storageKey: true,
            },
          },
        },
      });

      const memoryIds = memories.map((memory) => memory.id);

      const mediaUploads =
        memoryIds.length > 0
          ? await tx.memoryMediaUpload.findMany({
              where: {
                memoryId: { in: memoryIds },
              },
              select: {
                storageKey: true,
                expiresAt: true,
              },
            })
          : [];

      const now = new Date();
      const defaultNotBefore = new Date(
        now.getTime() + STORAGE_DELETION_GRACE_PERIOD_MS,
      );

      // Keep the latest safe deletion time for each unique storage object.
      const storageObjects = new Map<string, Date>();

      const addStorageObject = (storageKey: string, notBefore: Date) => {
        const existing = storageObjects.get(storageKey);
        if (!existing || notBefore > existing) {
          storageObjects.set(storageKey, notBefore);
        }
      };

      for (const memory of memories) {
        for (const media of memory.media) {
          addStorageObject(media.storageKey, defaultNotBefore);
        }
      }

      for (const upload of mediaUploads) {
        const notBefore = new Date(
          Math.max(now.getTime(), upload.expiresAt.getTime()) +
            STORAGE_DELETION_GRACE_PERIOD_MS,
        );
        addStorageObject(upload.storageKey, notBefore);
      }

      // Persist deletion requests before removing the database references.
      for (const [storageKey, notBefore] of storageObjects) {
        await tx.$executeRaw`
          INSERT INTO storage_object_deletions (
            id,
            storage_key,
            status,
            not_before,
            attempts,
            created_at,
            updated_at
          )
          VALUES (
            gen_random_uuid(),
            ${storageKey},
            'PENDING'::"StorageObjectDeletionStatus",
            ${notBefore},
            0,
            NOW(),
            NOW()
          )
          ON CONFLICT (storage_key)
          DO UPDATE SET
            not_before = GREATEST(
              storage_object_deletions.not_before,
              EXCLUDED.not_before
            ),
            updated_at = NOW()
        `;
      }

      if (boardIds.length > 0) {
        await tx.boardMember.deleteMany({
          where: { boardId: { in: boardIds } },
        });
      }

      await tx.memory.deleteMany({
        where: {
          OR: [
            ...(boardIds.length > 0 ? [{ boardId: { in: boardIds } }] : []),
            { authorId: userId },
          ],
        },
      });

      if (boardIds.length > 0) {
        await tx.board.deleteMany({
          where: { id: { in: boardIds } },
        });
      }

      await tx.invitation.deleteMany({
        where: {
          OR: [{ senderId: userId }, { recipientId: userId }],
        },
      });

      // Invalidate every session belonging to the deleted account.
      await tx.$executeRaw`
        DELETE FROM user_sessions
        WHERE sess->>'userId' = ${userId}
      `;

      await tx.user.delete({
        where: { id: userId },
      });

      return {
        deletedBoardsCount: boardIds.length,
        queuedStorageObjectsCount: storageObjects.size,
      };
    },
    {
      maxWait: 10_000,
      timeout: 30_000,
    },
  );
}
