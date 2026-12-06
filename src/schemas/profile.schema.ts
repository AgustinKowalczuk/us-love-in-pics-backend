import { z } from "zod";

import { emailSchema, nameSchema, passwordSchema } from "./common.schema.js";

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>["body"];

export type ChangeEmailInput = z.infer<typeof changeEmailSchema>["body"];

export type ConfirmEmailChangeInput = z.infer<
  typeof confirmEmailChangeSchema
>["body"];

export const updateProfileSchema = z.object({
  body: z
    .object({
      name: nameSchema,
    })
    .strict(),
});

export const changeEmailSchema = z.object({
  body: z
    .object({
      email: emailSchema,
      currentPassword: passwordSchema,
    })
    .strict(),
});

export const confirmEmailChangeSchema = z.object({
  body: z
    .object({
      token: z.string().length(64, "Invalid confirmation token"),
    })
    .strict(),
});
