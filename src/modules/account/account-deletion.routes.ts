import { Router } from "express";

import { requireAuth } from "../../middlewares/require-auth.js";
import { validateRequest } from "../../middlewares/validate-request.js";
import { deleteAccountSchema } from "../../schemas/account-deletion.schema.js";

import { deleteAccountController } from "./account-deletion.controller.js";

const router = Router();

router.delete(
  "/me",
  requireAuth,
  validateRequest({
    body: deleteAccountSchema.shape.body,
  }),
  deleteAccountController,
);

export default router;