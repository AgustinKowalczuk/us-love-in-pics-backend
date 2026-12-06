import { createHash, randomBytes } from "node:crypto";
import argon2 from "argon2";

import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import { mailer } from "../../config/mailer.js";
import { Prisma } from "../../generated/prisma/client.js";

import type {
  ChangeEmailInput,
  ConfirmEmailChangeInput,
  UpdateProfileInput,
} from "../../schemas/profile.schema.js";

const TOKEN_EXPIRATION_MINUTES = 30;

/**
 * Hashes an email change token before database storage.
 */
function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Escapes user-provided values before inserting them into HTML emails.
 */
function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return entities[character];
  });
}

/**
 * Retrieves the authenticated user's profile.
 */
export async function getProfile(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      emailVerifiedAt: true,
      createdAt: true,
    },
  });

  if (!user) {
    throw new Error("USER_NOT_FOUND");
  }

  return {
    ...user,
    emailVerified: Boolean(user.emailVerifiedAt),
  };
}

/**
 * Updates the authenticated user's profile name.
 */
export async function updateProfile(userId: string, input: UpdateProfileInput) {
  const user = await prisma.user.update({
    where: { id: userId },
    data: {
      name: input.name,
    },
    select: {
      id: true,
      name: true,
      email: true,
      emailVerifiedAt: true,
      createdAt: true,
    },
  });

  return {
    ...user,
    emailVerified: Boolean(user.emailVerifiedAt),
  };
}

/**
 * Requests an email change after verifying the current password.
 */
export async function requestEmailChange(
  userId: string,
  input: ChangeEmailInput,
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      passwordHash: true,
      emailVerifiedAt: true,
    },
  });

  if (!user) {
    throw new Error("USER_NOT_FOUND");
  }

  if (!user.emailVerifiedAt) {
    throw new Error("EMAIL_NOT_VERIFIED");
  }

  const isPasswordValid = await argon2.verify(
    user.passwordHash,
    input.currentPassword,
  );

  if (!isPasswordValid) {
    throw new Error("INVALID_CURRENT_PASSWORD");
  }

  if (input.email === user.email) {
    throw new Error("EMAIL_UNCHANGED");
  }

  const existingUser = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });

  if (existingUser) {
    throw new Error("EMAIL_ALREADY_REGISTERED");
  }

  const token = randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const now = new Date();

  const expiresAt = new Date(
    now.getTime() + TOKEN_EXPIRATION_MINUTES * 60 * 1000,
  );

  const emailChangeToken = await prisma.$transaction(async (tx) => {
    await tx.emailChangeToken.updateMany({
      where: {
        userId,
        usedAt: null,
      },
      data: {
        usedAt: now,
      },
    });

    return tx.emailChangeToken.create({
      data: {
        userId,
        newEmail: input.email,
        tokenHash,
        expiresAt,
      },
    });
  });

  const confirmationUrl = `${env.FRONTEND_URL}/confirm-email-change?token=${token}`;

  try {
    await mailer.sendMail({
      from: env.EMAIL_FROM,
      to: input.email,
      subject: "Confirm your Us Love In Pics email change",
      text: `Hello ${user.name}, confirm your new email address using this link: ${confirmationUrl}. This link expires in 30 minutes.`,
      html: `
        <h2>Confirm your new email address</h2>
        <p>Hello ${escapeHtml(user.name)},</p>
        <p>You requested to change your Us Love In Pics email address.</p>
        <p>Click the link below to confirm your new email:</p>
        <a href="${confirmationUrl}">Confirm new email</a>
        <p>This link expires in 30 minutes.</p>
        <p>If you did not request this change, you can ignore this email.</p>
      `,
    });
  } catch (error) {
    await prisma.emailChangeToken.updateMany({
      where: {
        id: emailChangeToken.id,
        usedAt: null,
      },
      data: {
        usedAt: new Date(),
      },
    });

    throw new Error("EMAIL_DELIVERY_FAILED", { cause: error });
  }
}

/**
 * Confirms an email change and updates the user's verified email address.
 */
export async function confirmEmailChange(input: ConfirmEmailChangeInput) {
  const tokenHash = hashToken(input.token);
  const now = new Date();

  try {
    await prisma.$transaction(async (tx) => {
      const emailChangeToken = await tx.emailChangeToken.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          userId: true,
          newEmail: true,
          expiresAt: true,
          usedAt: true,
        },
      });

      if (!emailChangeToken || emailChangeToken.usedAt) {
        throw new Error("INVALID_OR_USED_EMAIL_CHANGE_TOKEN");
      }

      if (emailChangeToken.expiresAt <= now) {
        throw new Error("EMAIL_CHANGE_TOKEN_EXPIRED");
      }

      const consumedToken = await tx.emailChangeToken.updateMany({
        where: {
          id: emailChangeToken.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          usedAt: now,
        },
      });

      if (consumedToken.count !== 1) {
        throw new Error("INVALID_OR_USED_EMAIL_CHANGE_TOKEN");
      }

      await tx.user.update({
        where: { id: emailChangeToken.userId },
        data: {
          email: emailChangeToken.newEmail,
          emailVerifiedAt: now,
        },
      });

      await tx.emailChangeToken.updateMany({
        where: {
          userId: emailChangeToken.userId,
          id: { not: emailChangeToken.id },
          usedAt: null,
        },
        data: {
          usedAt: now,
        },
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new Error("EMAIL_ALREADY_REGISTERED");
    }

    throw error;
  }
}
