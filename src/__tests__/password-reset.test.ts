
import argon2 from "argon2";
import request from "supertest";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { app } from "../app.js";
import { mailer } from "../config/mailer.js";
import { prisma } from "../config/prisma.js";

const PASSWORD = "MyPassword123!";
const NEW_PASSWORD = "NewPassword123!";

const FORGOT_PASSWORD_URL = "/api/v1/auth/forgot-password";
const RESET_PASSWORD_URL = "/api/v1/auth/reset-password";
const CHANGE_PASSWORD_URL = "/api/v1/auth/change-password";

/**
 * Creates a verified user with an authenticated session.
 */
async function createVerifiedUser(email: string) {
  const agent = request.agent(app);

  const registerResponse = await agent.post("/api/v1/auth/register").send({
    name: "Agustin",
    email,
    password: PASSWORD,
  });

  if (registerResponse.status !== 201) {
    throw new Error("TEST_USER_REGISTRATION_FAILED");
  }

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user) {
    throw new Error("TEST_USER_NOT_FOUND");
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { emailVerifiedAt: new Date() },
  });

  return { agent, user };
}

/**
 * Extracts the reset token from the mocked recovery email.
 */
function extractResetToken(
  sendMailSpy: ReturnType<typeof vi.spyOn>,
) {
  const mailOptions = sendMailSpy.mock.calls.at(-1)?.[0] as
    | { text?: string }
    | undefined;

  const resetUrl = mailOptions?.text?.match(/https?:\/\/\S+/)?.[0];

  if (!resetUrl) {
    throw new Error("RESET_URL_NOT_FOUND_IN_EMAIL");
  }

  const token = new URL(resetUrl).searchParams.get("token");

  if (!token) {
    throw new Error("RESET_TOKEN_NOT_FOUND");
  }

  return token;
}

beforeEach(async () => {
  await prisma.passwordResetToken.deleteMany();
  await prisma.memoryMedia.deleteMany();
  await prisma.memory.deleteMany();
  await prisma.boardMember.deleteMany();
  await prisma.board.deleteMany();
  await prisma.invitation.deleteMany();
  await prisma.emailVerificationToken.deleteMany();
  await prisma.user.deleteMany();

  await prisma.$executeRaw`DELETE FROM user_sessions`;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Password Reset", () => {
  describe("POST /forgot-password", () => {
    it("sends a password reset email to an existing user", async () => {
      await createVerifiedUser("agustin@example.com");

      const sendMailSpy = vi
        .spyOn(mailer, "sendMail")
        .mockResolvedValue({ messageId: "test-message" } as never);

      const response = await request(app)
        .post(FORGOT_PASSWORD_URL)
        .send({ email: "agustin@example.com" });

      expect(response.status).toBe(200);
      expect(response.body.message).toContain("If an account exists");
      expect(sendMailSpy).toHaveBeenCalledTimes(1);

      const token = extractResetToken(sendMailSpy);

      expect(token).toHaveLength(64);

      const storedToken = await prisma.passwordResetToken.findFirst({
        where: {
          userId: (
            await prisma.user.findUniqueOrThrow({
              where: { email: "agustin@example.com" },
              select: { id: true },
            })
          ).id,
        },
      });

      expect(storedToken).not.toBeNull();
      expect(storedToken?.tokenHash).not.toBe(token);
      expect(storedToken?.usedAt).toBeNull();
    });

    it("returns a generic response for a non-existing email", async () => {
      const sendMailSpy = vi.spyOn(mailer, "sendMail");

      const response = await request(app)
        .post(FORGOT_PASSWORD_URL)
        .send({ email: "unknown@example.com" });

      expect(response.status).toBe(200);
      expect(response.body.message).toContain("If an account exists");
      expect(sendMailSpy).not.toHaveBeenCalled();
    });

    it("invalidates previous reset tokens when requesting a new one", async () => {
      await createVerifiedUser("agustin@example.com");

      const sendMailSpy = vi
        .spyOn(mailer, "sendMail")
        .mockResolvedValue({ messageId: "test-message" } as never);

      await request(app)
        .post(FORGOT_PASSWORD_URL)
        .send({ email: "agustin@example.com" });

      await request(app)
        .post(FORGOT_PASSWORD_URL)
        .send({ email: "agustin@example.com" });

      const tokens = await prisma.passwordResetToken.findMany({
        orderBy: { createdAt: "asc" },
      });

      expect(tokens).toHaveLength(2);
      expect(tokens[0].usedAt).not.toBeNull();
      expect(tokens[1].usedAt).toBeNull();
      expect(sendMailSpy).toHaveBeenCalledTimes(2);
    });

    it("returns a generic response when email delivery fails", async () => {
      await createVerifiedUser("agustin@example.com");

      vi.spyOn(mailer, "sendMail").mockRejectedValue(
        new Error("SMTP connection failed"),
      );

      const response = await request(app)
        .post(FORGOT_PASSWORD_URL)
        .send({ email: "agustin@example.com" });

      expect(response.status).toBe(200);

      const token = await prisma.passwordResetToken.findFirst();

      expect(token?.usedAt).not.toBeNull();
    });
  });

  describe("POST /reset-password", () => {
    it("resets the password using a valid token", async () => {
      await createVerifiedUser("agustin@example.com");

      const sendMailSpy = vi
        .spyOn(mailer, "sendMail")
        .mockResolvedValue({ messageId: "test-message" } as never);

      await request(app)
        .post(FORGOT_PASSWORD_URL)
        .send({ email: "agustin@example.com" });

      const token = extractResetToken(sendMailSpy);

      const response = await request(app)
        .post(RESET_PASSWORD_URL)
        .send({
          token,
          password: NEW_PASSWORD,
        });

      expect(response.status).toBe(200);

      const user = await prisma.user.findUniqueOrThrow({
        where: { email: "agustin@example.com" },
      });

      expect(await argon2.verify(user.passwordHash, NEW_PASSWORD)).toBe(true);

      const resetToken = await prisma.passwordResetToken.findFirst();

      expect(resetToken?.usedAt).not.toBeNull();
    });

    it("rejects an invalid token", async () => {
      const response = await request(app)
        .post(RESET_PASSWORD_URL)
        .send({
          token: "invalid-token",
          password: NEW_PASSWORD,
        });

      expect(response.status).toBe(400);
    });

    it("rejects an expired token", async () => {
      await createVerifiedUser("agustin@example.com");

      const sendMailSpy = vi
        .spyOn(mailer, "sendMail")
        .mockResolvedValue({ messageId: "test-message" } as never);

      await request(app)
        .post(FORGOT_PASSWORD_URL)
        .send({ email: "agustin@example.com" });

      const token = extractResetToken(sendMailSpy);

      const storedToken = await prisma.passwordResetToken.findFirstOrThrow();

      await prisma.passwordResetToken.update({
        where: { id: storedToken.id },
        data: {
          expiresAt: new Date(Date.now() - 1000),
        },
      });

      const response = await request(app)
        .post(RESET_PASSWORD_URL)
        .send({
          token,
          password: NEW_PASSWORD,
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain("expired");
    });

    it("rejects a previously used token", async () => {
      await createVerifiedUser("agustin@example.com");

      const sendMailSpy = vi
        .spyOn(mailer, "sendMail")
        .mockResolvedValue({ messageId: "test-message" } as never);

      await request(app)
        .post(FORGOT_PASSWORD_URL)
        .send({ email: "agustin@example.com" });

      const token = extractResetToken(sendMailSpy);

      const firstResponse = await request(app)
        .post(RESET_PASSWORD_URL)
        .send({
          token,
          password: NEW_PASSWORD,
        });

      const secondResponse = await request(app)
        .post(RESET_PASSWORD_URL)
        .send({
          token,
          password: "AnotherPassword123!",
        });

      expect(firstResponse.status).toBe(200);
      expect(secondResponse.status).toBe(400);
    });

    it("invalidates all existing user sessions after resetting the password", async () => {
      const firstUser = await createVerifiedUser("agustin@example.com");

      const secondAgent = request.agent(app);

      await secondAgent.post("/api/v1/auth/login").send({
        email: "agustin@example.com",
        password: PASSWORD,
      });

      const sendMailSpy = vi
        .spyOn(mailer, "sendMail")
        .mockResolvedValue({ messageId: "test-message" } as never);

      await request(app)
        .post(FORGOT_PASSWORD_URL)
        .send({ email: "agustin@example.com" });

      const token = extractResetToken(sendMailSpy);

      const resetResponse = await request(app)
        .post(RESET_PASSWORD_URL)
        .send({
          token,
          password: NEW_PASSWORD,
        });

      expect(resetResponse.status).toBe(200);

      const firstSession = await firstUser.agent.get("/api/v1/auth/me");
      const secondSession = await secondAgent.get("/api/v1/auth/me");

      expect(firstSession.status).toBe(401);
      expect(secondSession.status).toBe(401);
    });
  });

  describe("PATCH /change-password", () => {
    it("changes the authenticated user's password", async () => {
      const { agent, user } = await createVerifiedUser(
        "agustin@example.com",
      );

      const response = await agent
        .patch(CHANGE_PASSWORD_URL)
        .send({
          currentPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
        });

      expect(response.status).toBe(200);

      const updatedUser = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });

      expect(
        await argon2.verify(updatedUser.passwordHash, NEW_PASSWORD),
      ).toBe(true);

      const session = await agent.get("/api/v1/auth/me");

      expect(session.status).toBe(200);
    });

    it("rejects an incorrect current password", async () => {
      const { agent } = await createVerifiedUser(
        "agustin@example.com",
      );

      const response = await agent
        .patch(CHANGE_PASSWORD_URL)
        .send({
          currentPassword: "WrongPassword123!",
          newPassword: NEW_PASSWORD,
        });

      expect(response.status).toBe(401);
    });

    it("rejects unauthenticated requests", async () => {
      const response = await request(app)
        .patch(CHANGE_PASSWORD_URL)
        .send({
          currentPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
        });

      expect(response.status).toBe(401);
    });

    it("rejects requests from users with unverified emails", async () => {
      const agent = request.agent(app);

      await agent.post("/api/v1/auth/register").send({
        name: "Agustin",
        email: "unverified@example.com",
        password: PASSWORD,
      });

      const response = await agent
        .patch(CHANGE_PASSWORD_URL)
        .send({
          currentPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
        });

      expect(response.status).toBe(403);
      expect(response.body.code).toBe("EMAIL_NOT_VERIFIED");
    });

    it("preserves the current session and invalidates other sessions", async () => {
      const { agent } = await createVerifiedUser(
        "agustin@example.com",
      );

      const secondAgent = request.agent(app);

      await secondAgent.post("/api/v1/auth/login").send({
        email: "agustin@example.com",
        password: PASSWORD,
      });

      const response = await agent
        .patch(CHANGE_PASSWORD_URL)
        .send({
          currentPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
        });

      expect(response.status).toBe(200);

      const currentSession = await agent.get("/api/v1/auth/me");
      const otherSession = await secondAgent.get("/api/v1/auth/me");

      expect(currentSession.status).toBe(200);
      expect(otherSession.status).toBe(401);
    });
  });
});
