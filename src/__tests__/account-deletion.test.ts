import argon2 from "argon2";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../app.js";
import { prisma } from "../config/prisma.js";

const PASSWORD = "MyPassword123!";
const WRONG_PASSWORD = "WrongPassword123!";
const DELETE_ACCOUNT_URL = "/api/v1/account/me";

/**
 * Cleans database tables before each test.
 */
async function cleanDatabase() {
  await prisma.storageObjectDeletion.deleteMany();
  await prisma.memoryMediaUpload.deleteMany();
  await prisma.memoryMedia.deleteMany();
  await prisma.memoryNote.deleteMany();
  await prisma.memory.deleteMany();
  await prisma.boardMember.deleteMany();
  await prisma.board.deleteMany();
  await prisma.invitation.deleteMany();
  await prisma.emailVerificationToken.deleteMany();
  await prisma.passwordResetToken.deleteMany();
  await prisma.emailChangeToken.deleteMany();
  await prisma.user.deleteMany();

  await prisma.$executeRaw`DELETE FROM user_sessions`;
}

/**
 * Creates a verified user with an authenticated session.
 */
async function createAuthenticatedUser(email: string) {
  const agent = request.agent(app);

  const registration = await agent.post("/api/v1/auth/register").send({
    name: "Agustin",
    email,
    password: PASSWORD,
  });

  if (registration.status !== 201) {
    throw new Error("TEST_USER_REGISTRATION_FAILED");
  }

  const user = await prisma.user.findUniqueOrThrow({
    where: { email },
  });

  await prisma.user.update({
    where: { id: user.id },
    data: { emailVerifiedAt: new Date() },
  });

  return { agent, user };
}

/**
 * Creates a verified partner account without an authenticated session.
 */
async function createPartner(email: string) {
  return prisma.user.create({
    data: {
      name: "Mayra",
      email,
      passwordHash: await argon2.hash(PASSWORD),
      emailVerifiedAt: new Date(),
    },
  });
}

/**
 * Creates a board with an owner and a partner.
 */
async function createBoardWithMembers(
  ownerId: string,
  partnerId: string,
  status: "ACTIVE" | "ARCHIVED" = "ACTIVE",
) {
  return prisma.board.create({
    data: {
      name: "Agustin&Mayra",
      status,
      archivedAt: status === "ARCHIVED" ? new Date() : null,
      members: {
        create: [
          {
            userId: ownerId,
            role: "OWNER",
            status,
            archivedAt: status === "ARCHIVED" ? new Date() : null,
          },
          {
            userId: partnerId,
            role: "PARTNER",
            status,
            archivedAt: status === "ARCHIVED" ? new Date() : null,
          },
        ],
      },
    },
  });
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("Account Deletion", () => {
  describe("DELETE /api/v1/account/me", () => {
    it("rejects requests without an authenticated session", async () => {
      const response = await request(app)
        .delete(DELETE_ACCOUNT_URL)
        .send({ currentPassword: PASSWORD });

      expect(response.status).toBe(401);
    });

    it("rejects requests without a current password", async () => {
      const { agent } = await createAuthenticatedUser("agustin@example.com");

      const response = await agent.delete(DELETE_ACCOUNT_URL).send({});

      expect(response.status).toBe(400);

      const user = await prisma.user.findUnique({
        where: { email: "agustin@example.com" },
      });

      expect(user).not.toBeNull();
    });

    it("rejects an incorrect current password without deleting account data", async () => {
      const { agent, user } = await createAuthenticatedUser(
        "agustin@example.com",
      );

      const partner = await createPartner("mayra@example.com");

      const board = await createBoardWithMembers(user.id, partner.id);

      const response = await agent
        .delete(DELETE_ACCOUNT_URL)
        .send({ currentPassword: WRONG_PASSWORD });

      expect(response.status).toBe(401);
      expect(response.body.message).toContain("incorrect");

      const existingUser = await prisma.user.findUnique({
        where: { id: user.id },
      });

      const existingBoard = await prisma.board.findUnique({
        where: { id: board.id },
      });

      expect(existingUser).not.toBeNull();
      expect(existingBoard).not.toBeNull();

      const session = await agent.get("/api/v1/auth/me");

      expect(session.status).toBe(200);
    });

    it("permanently deletes the account and all associated boards", async () => {
      const { agent, user } = await createAuthenticatedUser(
        "agustin@example.com",
      );

      const partner = await createPartner("mayra@example.com");

      const activeBoard = await createBoardWithMembers(
        user.id,
        partner.id,
        "ACTIVE",
      );

      const archivedBoard = await createBoardWithMembers(
        user.id,
        partner.id,
        "ARCHIVED",
      );

      const response = await agent
        .delete(DELETE_ACCOUNT_URL)
        .send({ currentPassword: PASSWORD });

      expect(response.status).toBe(200);
      expect(response.body.status).toBe("success");
      expect(response.body.message).toContain("deleted");
      expect(response.body.data.deletedBoardsCount).toBe(2);

      const deletedUser = await prisma.user.findUnique({
        where: { id: user.id },
      });

      const remainingPartner = await prisma.user.findUnique({
        where: { id: partner.id },
      });

      const remainingBoards = await prisma.board.findMany({
        where: {
          id: { in: [activeBoard.id, archivedBoard.id] },
        },
      });

      expect(deletedUser).toBeNull();
      expect(remainingPartner).not.toBeNull();
      expect(remainingBoards).toHaveLength(0);

      const partnerMemberships = await prisma.boardMember.findMany({
        where: { userId: partner.id },
      });

      expect(partnerMemberships).toHaveLength(0);
    });

    it("preserves the partner account after deleting the shared board", async () => {
      const { agent, user } = await createAuthenticatedUser(
        "agustin@example.com",
      );

      const partner = await createPartner("mayra@example.com");

      const board = await createBoardWithMembers(user.id, partner.id);

      const response = await agent
        .delete(DELETE_ACCOUNT_URL)
        .send({ currentPassword: PASSWORD });

      expect(response.status).toBe(200);

      const remainingPartner = await prisma.user.findUnique({
        where: { id: partner.id },
      });

      expect(remainingPartner).not.toBeNull();

      const remainingBoard = await prisma.board.findUnique({
        where: { id: board.id },
      });

      expect(remainingBoard).toBeNull();

      const memberships = await prisma.boardMember.findMany({
        where: { userId: partner.id },
      });

      expect(memberships).toHaveLength(0);
    });

    it("invalidates all sessions belonging to the deleted account", async () => {
      const { agent, user } = await createAuthenticatedUser(
        "agustin@example.com",
      );

      const secondAgent = request.agent(app);

      const loginResponse = await secondAgent.post("/api/v1/auth/login").send({
        email: "agustin@example.com",
        password: PASSWORD,
      });

      expect(loginResponse.status).toBe(200);

      const response = await agent
        .delete(DELETE_ACCOUNT_URL)
        .send({ currentPassword: PASSWORD });

      expect(response.status).toBe(200);

      const currentSession = await agent.get("/api/v1/auth/me");
      const secondSession = await secondAgent.get("/api/v1/auth/me");

      expect(currentSession.status).toBe(401);
      expect(secondSession.status).toBe(401);

      const remainingSessions = await prisma.$queryRaw<{ sid: string }[]>`
        SELECT sid
        FROM user_sessions
        WHERE sess->>'userId' = ${user.id}
      `;

      expect(remainingSessions).toHaveLength(0);
    });

    it("does not delete another user's unrelated boards", async () => {
      const { agent, user } = await createAuthenticatedUser("user@example.com");

      const partner = await createPartner("partner@example.com");
      const otherUser = await createPartner("other-user@example.com");
      const otherPartner = await createPartner("other-partner@example.com");

      const sharedBoard = await createBoardWithMembers(user.id, partner.id);

      const unrelatedBoard = await createBoardWithMembers(
        otherUser.id,
        otherPartner.id,
      );

      const response = await agent
        .delete(DELETE_ACCOUNT_URL)
        .send({ currentPassword: PASSWORD });

      expect(response.status).toBe(200);

      const remainingBoard = await prisma.board.findUnique({
        where: { id: unrelatedBoard.id },
      });

      expect(remainingBoard).not.toBeNull();

      const deletedBoard = await prisma.board.findUnique({
        where: { id: sharedBoard.id },
      });

      expect(deletedBoard).toBeNull();

      const remainingOtherUser = await prisma.user.findUnique({
        where: { id: otherUser.id },
      });

      expect(remainingOtherUser).not.toBeNull();
    });
  });
});
