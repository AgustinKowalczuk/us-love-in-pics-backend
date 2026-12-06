import type { Request, Response } from "express";

import {
  confirmEmailChange,
  getProfile,
  requestEmailChange,
  updateProfile,
} from "./profile.service.js";

/**
 * Retrieves the authenticated user's profile.
 */
export async function getProfileController(req: Request, res: Response) {
  try {
    const user = await getProfile(req.session.userId!);

    return res.status(200).json({
      status: "success",
      data: { user },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "USER_NOT_FOUND") {
      return res.status(404).json({
        status: "error",
        message: "User not found",
      });
    }

    throw error;
  }
}

/**
 * Updates the authenticated user's profile.
 */
export async function updateProfileController(req: Request, res: Response) {
  try {
    const user = await updateProfile(req.session.userId!, req.body);

    return res.status(200).json({
      status: "success",
      message: "Profile updated successfully",
      data: { user },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "USER_NOT_FOUND") {
      return res.status(404).json({
        status: "error",
        message: "User not found",
      });
    }

    throw error;
  }
}

/**
 * Requests confirmation of a new email address.
 */
export async function requestEmailChangeController(
  req: Request,
  res: Response,
) {
  try {
    await requestEmailChange(req.session.userId!, req.body);

    return res.status(200).json({
      status: "success",
      message: "A confirmation email has been sent to the new address",
    });
  } catch (error) {
    if (!(error instanceof Error)) throw error;

    const errors: Record<string, { status: number; message: string }> = {
      USER_NOT_FOUND: { status: 404, message: "User not found" },
      EMAIL_NOT_VERIFIED: {
        status: 403,
        message: "Your current email address must be verified",
      },
      INVALID_CURRENT_PASSWORD: {
        status: 401,
        message: "Current password is incorrect",
      },
      EMAIL_UNCHANGED: {
        status: 400,
        message: "The new email address must be different",
      },
      EMAIL_ALREADY_REGISTERED: {
        status: 409,
        message: "This email address is already registered",
      },
      EMAIL_DELIVERY_FAILED: {
        status: 502,
        message: "Unable to send the confirmation email",
      },
    };

    const mappedError = errors[error.message];

    if (mappedError) {
      return res.status(mappedError.status).json({
        status: "error",
        message: mappedError.message,
      });
    }

    throw error;
  }
}

/**
 * Confirms a new email address using its verification token.
 */
export async function confirmEmailChangeController(
  req: Request,
  res: Response,
) {
  try {
    await confirmEmailChange(req.body);

    return res.status(200).json({
      status: "success",
      message: "Email address updated successfully",
    });
  } catch (error) {
    if (!(error instanceof Error)) throw error;

    const errors: Record<string, { status: number; message: string }> = {
      INVALID_OR_USED_EMAIL_CHANGE_TOKEN: {
        status: 400,
        message: "Invalid or already used confirmation token",
      },
      EMAIL_CHANGE_TOKEN_EXPIRED: {
        status: 410,
        message: "Confirmation token has expired",
      },
      EMAIL_ALREADY_REGISTERED: {
        status: 409,
        message: "This email address is already registered",
      },
    };

    const mappedError = errors[error.message];

    if (mappedError) {
      return res.status(mappedError.status).json({
        status: "error",
        message: mappedError.message,
      });
    }

    throw error;
  }
}
