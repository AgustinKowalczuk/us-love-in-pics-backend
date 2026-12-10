import { z } from "zod";

export const deleteAccountSchema = z.object({
  body: z.object({
    currentPassword: z.string().min(1, "Current password is required"),
  }),
});

export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>["body"];
