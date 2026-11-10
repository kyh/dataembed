import { z } from "zod";

export const EMAIL_DELIVERIES = ["sent", "logged", "off", "failed"] as const;

export const emailDeliverySchema = z
  .enum(EMAIL_DELIVERIES)
  .describe(
    "What became of the email: sent (the provider accepted it), logged (a development server wrote it to its log), off (this deployment sends no email), failed (the provider refused it or couldn't be reached). The change it announced stands either way.",
  );
export type EmailDelivery = z.infer<typeof emailDeliverySchema>;
