import { z } from "zod";

import { emailSchema, passwordSchema } from "./common.schema.js";

export const requestPasswordResetSchema = z.object({
  body: z.object({
    email: emailSchema,
  }),
});

export const resetPasswordSchema = z.object({
  body: z.object({
    token: z.string().trim().min(1, "Reset token is required"),
    password: passwordSchema,
  }),
});

export const changePasswordSchema = z.object({
  body: z.object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: passwordSchema,
  }),
});

export type RequestPasswordResetInput = z.infer<
  typeof requestPasswordResetSchema
>["body"];

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>["body"];

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>["body"];
