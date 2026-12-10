import type { RequestHandler } from "express";

import { deleteAccount } from "./account-deletion.service.js";

/**
 * Permanently deletes the authenticated user's account and associated data.
 */
export const deleteAccountController: RequestHandler = async (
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

    const result = await deleteAccount(userId, req.body);

    req.session.destroy((error) => {
      if (error) {
        next(error);
        return;
      }

      res.clearCookie("uslove.sid", {
        path: "/",
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
      });

      res.status(200).json({
        status: "success",
        message: "Account deleted successfully.",
        data: result,
      });
    });
  } catch (error) {
    if (error instanceof Error) {
      const errorResponses: Record<
        string,
        { status: number; message: string }
      > = {
        USER_NOT_FOUND: {
          status: 404,
          message: "User not found.",
        },
        INVALID_CURRENT_PASSWORD: {
          status: 401,
          message: "Current password is incorrect.",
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
