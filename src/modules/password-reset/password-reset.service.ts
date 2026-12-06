import { createHash, randomBytes } from "node:crypto";
import argon2 from "argon2";

import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import { mailer } from "../../config/mailer.js";
import type { Prisma } from "../../generated/prisma/client.js";

import type {
  ChangePasswordInput,
  ResetPasswordInput,
} from "../../schemas/password-reset.schema.js";

const TOKEN_EXPIRATION_MINUTES = 30;

/**
 * Hashes a password reset token before database storage.
 */
function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Invalidates all active sessions belonging to a user.
 */
async function invalidateUserSessions(
  tx: Prisma.TransactionClient,
  userId: string,
  exceptSessionId?: string,
) {
  if (exceptSessionId) {
    await tx.$executeRaw`
      DELETE FROM user_sessions
      WHERE sess->>'userId' = ${userId}
      AND sid <> ${exceptSessionId}
    `;
    return;
  }

  await tx.$executeRaw`
    DELETE FROM user_sessions
    WHERE sess->>'userId' = ${userId}
  `;
}

/**
 * Creates a password reset token and sends the recovery email.
 */
export async function requestPasswordReset(email: string) {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      email: true,
    },
  });

  // Keep the response generic to prevent account enumeration.
  if (!user) return;

  const token = randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);

  const expiresAt = new Date(Date.now() + TOKEN_EXPIRATION_MINUTES * 60 * 1000);

  const resetToken = await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: {
        userId: user.id,
        usedAt: null,
      },
      data: {
        usedAt: new Date(),
      },
    });

    return tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });
  });

  const resetUrl = `${env.FRONTEND_URL}/reset-password?token=${token}`;

  try {
    await mailer.sendMail({
      from: env.EMAIL_FROM,
      to: user.email,
      subject: "Reset your Us Love In Pics password",
      text: `Hello ${user.name}, reset your password using this link: ${resetUrl}`,
      html: `
        <h2>Password reset request</h2>
        <p>Hello ${user.name},</p>
        <p>Click the link below to reset your password:</p>
        <a href="${resetUrl}">Reset password</a>
        <p>This link expires in 30 minutes.</p>
        <p>If you did not request this, you can ignore this email.</p>
      `,
    });
  } catch (error) {
    await prisma.passwordResetToken.updateMany({
      where: {
        id: resetToken.id,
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
 * Validates a reset token and updates the user's password.
 */
export async function resetPassword(input: ResetPasswordInput) {
  const tokenHash = hashToken(input.token);
  const now = new Date();

  const newPasswordHash = await argon2.hash(input.password);

  await prisma.$transaction(async (tx) => {
    const resetToken = await tx.passwordResetToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        usedAt: true,
      },
    });

    if (!resetToken || resetToken.usedAt) {
      throw new Error("INVALID_OR_USED_RESET_TOKEN");
    }

    if (resetToken.expiresAt <= now) {
      throw new Error("PASSWORD_RESET_TOKEN_EXPIRED");
    }

    const consumedToken = await tx.passwordResetToken.updateMany({
      where: {
        id: resetToken.id,
        usedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        usedAt: now,
      },
    });

    if (consumedToken.count !== 1) {
      throw new Error("INVALID_OR_USED_RESET_TOKEN");
    }

    await tx.user.update({
      where: { id: resetToken.userId },
      data: {
        passwordHash: newPasswordHash,
      },
    });

    await tx.passwordResetToken.updateMany({
      where: {
        userId: resetToken.userId,
        id: { not: resetToken.id },
        usedAt: null,
      },
      data: {
        usedAt: now,
      },
    });

    await invalidateUserSessions(tx, resetToken.userId);
  });
}

/**
 * Changes the authenticated user's password.
 */
export async function changePassword(
  userId: string,
  sessionId: string,
  input: ChangePasswordInput,
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      passwordHash: true,
    },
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

  if (input.currentPassword === input.newPassword) {
    throw new Error("NEW_PASSWORD_MUST_BE_DIFFERENT");
  }

  const newPasswordHash = await argon2.hash(input.newPassword);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: {
        passwordHash: newPasswordHash,
      },
    });

    await tx.passwordResetToken.updateMany({
      where: {
        userId,
        usedAt: null,
      },
      data: {
        usedAt: now,
      },
    });
    await invalidateUserSessions(tx, userId, sessionId);
  });
}
