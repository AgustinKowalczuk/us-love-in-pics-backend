import { Router } from "express";

import { requireAuth } from "../../middlewares/require-auth.js";
import { validateRequest } from "../../middlewares/validate-request.js";
import { loginSchema, registerSchema } from "../../schemas/auth.schema.js";
import { requireVerifiedEmail } from "../../middlewares/require-verified-email.js";

//controllers
import {
  loginController,
  logoutController,
  meController,
  registerController,
} from "./auth.controller.js";

import {
  changePasswordSchema,
  requestPasswordResetSchema,
  resetPasswordSchema,
} from "../../schemas/password-reset.schema.js";

import {
  changePasswordController,
  requestPasswordResetController,
  resetPasswordController,
} from "../password-reset/password-reset.controller.js";

const router = Router();

router.post(
  "/register",
  validateRequest({ body: registerSchema }),
  registerController,
);

router.post("/login", validateRequest({ body: loginSchema }), loginController);

// Password recovery
router.post(
  "/forgot-password",
  validateRequest({ body: requestPasswordResetSchema.shape.body }),
  requestPasswordResetController,
);

router.post(
  "/reset-password",
  validateRequest({ body: resetPasswordSchema.shape.body }),
  resetPasswordController,
);

// Authenticated password change
router.patch(
  "/change-password",
  requireAuth,
  requireVerifiedEmail,
  validateRequest({ body: changePasswordSchema.shape.body }),
  changePasswordController,
);

router.get("/me", requireAuth, meController);

router.post("/logout", logoutController);

export default router;
