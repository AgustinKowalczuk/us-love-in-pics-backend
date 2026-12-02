
import { Router } from "express";

import { requireVerifiedEmail } from "../../middlewares/require-verified-email.js";
import { validateRequest } from "../../middlewares/validate-request.js";

import {
  memoryMediaMemoryParamsSchema,
  memoryMediaParamsSchema,
  updateMemoryMediaSchema,
} from "../../schemas/memory-media.schema.js";

import {
  getMemoryMediaController,
  updateMemoryMediaController,
  deleteMemoryMediaController,
} from "./memory-media.controller.js";

const router = Router();

// Retrieve all media metadata belonging to a memory pin.
router.get(
  "/:memoryId/media",
  requireVerifiedEmail,
  validateRequest({ params: memoryMediaMemoryParamsSchema }),
  getMemoryMediaController,
);

// Update media metadata by its ID.
router.patch(
  "/media/:id",
  requireVerifiedEmail,
  validateRequest({
    params: memoryMediaParamsSchema,
    body: updateMemoryMediaSchema,
  }),
  updateMemoryMediaController,
);

// Delete media metadata by its ID.
router.delete(
  "/media/:id",
  requireVerifiedEmail,
  validateRequest({ params: memoryMediaParamsSchema }),
  deleteMemoryMediaController,
);

export default router;
