import type { RequestHandler } from "express";

import {
  changePassword,
  requestPasswordReset,
  resetPassword,
} from "./password-reset.service.js";

/**
 * Requests a password reset email without exposing account existence.
 */
export const requestPasswordResetController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    await requestPasswordReset(req.body.email);

    res.status(200).json({
      status: "success",
      message:
        "If an account exists for this email, password reset instructions will be sent.",
    });
  } catch (error) {
    if (error instanceof Error && error.message === "EMAIL_DELIVERY_FAILED") {
      res.status(200).json({
        status: "success",
        message:
          "If an account exists for this email, password reset instructions will be sent.",
      });
      return;
    }

    next(error);
  }
};

/**
 * Resets a user's password using a valid recovery token.
 */
export const resetPasswordController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    await resetPassword(req.body);

    res.status(200).json({
      status: "success",
      message: "Password reset successfully.",
    });
  } catch (error) {
    if (error instanceof Error) {
      const errorResponses: Record<
        string,
        { status: number; message: string }
      > = {
        INVALID_OR_USED_RESET_TOKEN: {
          status: 400,
          message: "Invalid or already used password reset token.",
        },
        PASSWORD_RESET_TOKEN_EXPIRED: {
          status: 400,
          message: "Password reset token has expired.",
        },
      };

      const response = errorResponses[error.message];

      if (response) {
        res.status(response.status).json({
          status: "error",
          message: response.message,
        });
        return;
      }
    }

    next(error);
  }
};

/**
 * Changes the authenticated user's password.
 */
export const changePasswordController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const userId = req.session.userId;

    if (!userId) {
      res.status(401).json({
        status: "error",
        message: "Authentication required.",
      });
      return;
    }

    await changePassword(userId, req.sessionID, req.body);

    res.status(200).json({
      status: "success",
      message: "Password changed successfully.",
    });
  } catch (error) {
    if (error instanceof Error) {
      const errorResponses: Record<
        string,
        { status: number; message: string }
      > = {
        INVALID_CURRENT_PASSWORD: {
          status: 401,
          message: "Current password is incorrect.",
        },
        NEW_PASSWORD_MUST_BE_DIFFERENT: {
          status: 400,
          message: "New password must be different from the current password.",
        },
        USER_NOT_FOUND: {
          status: 404,
          message: "User not found.",
        },
      };

      const response = errorResponses[error.message];

      if (response) {
        res.status(response.status).json({
          status: "error",
          message: response.message,
        });
        return;
      }
    }

    next(error);
  }
};
