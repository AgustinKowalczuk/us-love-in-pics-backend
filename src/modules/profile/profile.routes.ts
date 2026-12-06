import { Router } from "express";

import {
  confirmEmailChangeController,
  getProfileController,
  requestEmailChangeController,
  updateProfileController,
} from "./profile.controller.js";

import { requireAuth } from "../../middlewares/require-auth.js";
import { requireVerifiedEmail } from "../../middlewares/require-verified-email.js";
import { validateRequest } from "../../middlewares/validate-request.js";

import {
  changeEmailSchema,
  confirmEmailChangeSchema,
  updateProfileSchema,
} from "../../schemas/profile.schema.js";

const router = Router();

router.get("/me", requireAuth, getProfileController);

router.patch(
  "/me",
  requireAuth,
  validateRequest({ body: updateProfileSchema.shape.body }),
  updateProfileController,
);

router.post(
  "/me/change-email",
  requireAuth,
  requireVerifiedEmail,
  validateRequest({ body: changeEmailSchema.shape.body }),
  requestEmailChangeController,
);

router.post(
  "/confirm-email",
  validateRequest({ body: confirmEmailChangeSchema.shape.body }),
  confirmEmailChangeController,
);

export default router;
