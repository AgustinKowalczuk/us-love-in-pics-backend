import { Router } from "express";

import authRoutes from "../modules/auth/auth.routes.js";
import boardRoutes from "../modules/boards/board.routes.js";
import healthRouter from "../modules/health/health.routes.js";
import memoryRoutes from "../modules/memories/memory.routes.js";
import profileRoutes from "../modules/profile/profile.routes.js";
import memoryNoteRoutes from "../modules/memories/memory-note.routes.js";
import memoryMediaRoutes from "../modules/memories/memory-media.routes.js";
import invitationRoutes from "../modules/invitations/invitation.routes.js";
import accountDeletionRoutes from "../modules/account/account-deletion.routes.js";
import emailVerificationRoutes from "../modules/email-verification/email-verification.routes.js";

const apiRouter = Router();

apiRouter.use("/auth", authRoutes);
apiRouter.use("/boards", boardRoutes);
apiRouter.use("/users", profileRoutes);
apiRouter.use("/health", healthRouter);
apiRouter.use("/memories", memoryRoutes);
apiRouter.use("/memories", memoryNoteRoutes);
apiRouter.use("/memories", memoryMediaRoutes);
apiRouter.use("/invitations", invitationRoutes);
apiRouter.use("/account", accountDeletionRoutes);
apiRouter.use("/email-verification", emailVerificationRoutes);

export default apiRouter;
