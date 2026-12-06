import argon2 from "argon2";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { app } from "../app.js";
import { mailer } from "../config/mailer.js";
import { prisma } from "../config/prisma.js";

const PASSWORD = "MyPassword123!";

const PROFILE_URL = "/api/v1/users/me";
const CHANGE_EMAIL_URL = "/api/v1/users/me/change-email";
const CONFIRM_EMAIL_URL = "/api/v1/users/confirm-email";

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
 * Extracts the email change token from the mocked confirmation email.
 */
function extractEmailChangeToken(sendMailSpy: ReturnType<typeof vi.spyOn>) {
  const mailOptions = sendMailSpy.mock.calls.at(-1)?.[0] as
    { text?: string } | undefined;

  const confirmationUrl = mailOptions?.text
    ?.match(/https?:\/\/\S+/)?.[0]
    .replace(/[.,!?]+$/, "");

  if (!confirmationUrl) {
    throw new Error("CONFIRMATION_URL_NOT_FOUND_IN_EMAIL");
  }

  const token = new URL(confirmationUrl).searchParams.get("token");

  if (!token) {
    throw new Error("EMAIL_CHANGE_TOKEN_NOT_FOUND");
  }

  return token;
}

/**
 * Requests an email change and returns its confirmation token.
 */
async function requestEmailChange(
  agent: ReturnType<typeof request.agent>,
  newEmail: string,
) {
  const sendMailSpy = vi
    .spyOn(mailer, "sendMail")
    .mockResolvedValue({ messageId: "test-message" } as never);

  const response = await agent.post(CHANGE_EMAIL_URL).send({
    email: newEmail,
    currentPassword: PASSWORD,
  });

  return {
    response,
    token: extractEmailChangeToken(sendMailSpy),
    sendMailSpy,
  };
}

beforeEach(async () => {
  await prisma.emailChangeToken.deleteMany();
  await prisma.passwordResetToken.deleteMany();
  await prisma.emailVerificationToken.deleteMany();
  await prisma.memoryMedia.deleteMany();
  await prisma.memory.deleteMany();
  await prisma.boardMember.deleteMany();
  await prisma.board.deleteMany();
  await prisma.invitation.deleteMany();
  await prisma.user.deleteMany();

  await prisma.$executeRaw`DELETE FROM user_sessions`;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Profile Management", () => {
  describe("GET /users/me", () => {
    it("returns the authenticated user's profile", async () => {
      const { agent, user } = await createVerifiedUser("agustin@example.com");

      const response = await agent.get(PROFILE_URL);

      expect(response.status).toBe(200);
      expect(response.body.data.user).toMatchObject({
        id: user.id,
        name: "Agustin",
        email: "agustin@example.com",
        emailVerified: true,
      });
    });

    it("rejects unauthenticated requests", async () => {
      const response = await request(app).get(PROFILE_URL);

      expect(response.status).toBe(401);
    });
  });

  describe("PATCH /users/me", () => {
    it("updates the authenticated user's name", async () => {
      const { agent, user } = await createVerifiedUser("agustin@example.com");

      const response = await agent.patch(PROFILE_URL).send({
        name: "Agustin Updated",
      });

      expect(response.status).toBe(200);
      expect(response.body.data.user.name).toBe("Agustin Updated");

      const updatedUser = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });

      expect(updatedUser.name).toBe("Agustin Updated");
    });

    it("rejects unauthenticated requests", async () => {
      const response = await request(app).patch(PROFILE_URL).send({
        name: "Agustin Updated",
      });

      expect(response.status).toBe(401);
    });
  });

  describe("POST /users/me/change-email", () => {
    it("sends a confirmation email to the new address", async () => {
      const { agent, user } = await createVerifiedUser("agustin@example.com");

      const sendMailSpy = vi
        .spyOn(mailer, "sendMail")
        .mockResolvedValue({ messageId: "test-message" } as never);

      const response = await agent.post(CHANGE_EMAIL_URL).send({
        email: "new@example.com",
        currentPassword: PASSWORD,
      });

      expect(response.status).toBe(200);
      expect(sendMailSpy).toHaveBeenCalledTimes(1);

      const mailOptions = sendMailSpy.mock.calls[0][0] as {
        to: string;
      };

      expect(mailOptions.to).toBe("new@example.com");

      const token = extractEmailChangeToken(sendMailSpy);

      expect(token).toHaveLength(64);

      const storedToken = await prisma.emailChangeToken.findFirst({
        where: { userId: user.id },
      });

      expect(storedToken).not.toBeNull();
      expect(storedToken?.tokenHash).not.toBe(token);
      expect(storedToken?.newEmail).toBe("new@example.com");
      expect(storedToken?.usedAt).toBeNull();
    });

    it("keeps the current email until confirmation", async () => {
      const { agent, user } = await createVerifiedUser("agustin@example.com");

      await requestEmailChange(agent, "new@example.com");

      const unchangedUser = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });

      expect(unchangedUser.email).toBe("agustin@example.com");
    });

    it("rejects an incorrect current password", async () => {
      const { agent } = await createVerifiedUser("agustin@example.com");

      const response = await agent.post(CHANGE_EMAIL_URL).send({
        email: "new@example.com",
        currentPassword: "WrongPassword123!",
      });

      expect(response.status).toBe(401);
    });

    it("rejects an email address already registered", async () => {
      const { agent } = await createVerifiedUser("agustin@example.com");

      await createVerifiedUser("existing@example.com");

      const response = await agent.post(CHANGE_EMAIL_URL).send({
        email: "existing@example.com",
        currentPassword: PASSWORD,
      });

      expect(response.status).toBe(409);
    });

    it("rejects an unchanged email address", async () => {
      const { agent } = await createVerifiedUser("agustin@example.com");

      const response = await agent.post(CHANGE_EMAIL_URL).send({
        email: "agustin@example.com",
        currentPassword: PASSWORD,
      });

      expect(response.status).toBe(400);
    });

    it("rejects unauthenticated requests", async () => {
      const response = await request(app).post(CHANGE_EMAIL_URL).send({
        email: "new@example.com",
        currentPassword: PASSWORD,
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

      const response = await agent.post(CHANGE_EMAIL_URL).send({
        email: "new@example.com",
        currentPassword: PASSWORD,
      });

      expect(response.status).toBe(403);
    });

    it("invalidates previous pending email change tokens", async () => {
      const { agent } = await createVerifiedUser("agustin@example.com");

      const sendMailSpy = vi
        .spyOn(mailer, "sendMail")
        .mockResolvedValue({ messageId: "test-message" } as never);

      await agent.post(CHANGE_EMAIL_URL).send({
        email: "first@example.com",
        currentPassword: PASSWORD,
      });

      await agent.post(CHANGE_EMAIL_URL).send({
        email: "second@example.com",
        currentPassword: PASSWORD,
      });

      const tokens = await prisma.emailChangeToken.findMany({
        orderBy: { createdAt: "asc" },
      });

      expect(tokens).toHaveLength(2);
      expect(tokens[0].usedAt).not.toBeNull();
      expect(tokens[1].usedAt).toBeNull();
      expect(sendMailSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe("POST /users/confirm-email", () => {
    it("confirms the new email address using a valid token", async () => {
      const { agent, user } = await createVerifiedUser("agustin@example.com");

      const { token, response: requestResponse } = await requestEmailChange(
        agent,
        "new@example.com",
      );

      expect(requestResponse.status).toBe(200);

      const response = await request(app)
        .post(CONFIRM_EMAIL_URL)
        .send({ token });

      expect(response.status).toBe(200);

      const updatedUser = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });

      expect(updatedUser.email).toBe("new@example.com");
      expect(updatedUser.emailVerifiedAt).not.toBeNull();

      const storedToken = await prisma.emailChangeToken.findFirstOrThrow({
        where: { userId: user.id },
      });

      expect(storedToken.usedAt).not.toBeNull();
    });

    it("rejects an invalid token", async () => {
      const response = await request(app)
        .post(CONFIRM_EMAIL_URL)
        .send({ token: "a".repeat(64) });

      expect(response.status).toBe(400);
    });

    it("rejects an expired token", async () => {
      const { agent } = await createVerifiedUser("agustin@example.com");

      const { token } = await requestEmailChange(agent, "new@example.com");

      const storedToken = await prisma.emailChangeToken.findFirstOrThrow();

      await prisma.emailChangeToken.update({
        where: { id: storedToken.id },
        data: {
          expiresAt: new Date(Date.now() - 1000),
        },
      });

      const response = await request(app)
        .post(CONFIRM_EMAIL_URL)
        .send({ token });

      expect(response.status).toBe(410);
    });

    it("rejects a previously used token", async () => {
      const { agent } = await createVerifiedUser("agustin@example.com");

      const { token } = await requestEmailChange(agent, "new@example.com");

      const firstResponse = await request(app)
        .post(CONFIRM_EMAIL_URL)
        .send({ token });

      const secondResponse = await request(app)
        .post(CONFIRM_EMAIL_URL)
        .send({ token });

      expect(firstResponse.status).toBe(200);
      expect(secondResponse.status).toBe(400);
    });

    it("does not require an authenticated session", async () => {
      const { agent } = await createVerifiedUser("agustin@example.com");

      const { token } = await requestEmailChange(agent, "new@example.com");

      const response = await request(app)
        .post(CONFIRM_EMAIL_URL)
        .send({ token });

      expect(response.status).toBe(200);
    });
  });
});
