import { z } from "zod";

import { jsonObjectSchema } from "../value/value-schema.ts";

export const threadSchema = z.object({
  createdAt: z.string(),
  id: z.string(),
  spent: z.boolean(),
  title: z.string(),
  updatedAt: z.string(),
});

export type Thread = z.infer<typeof threadSchema>;

const THREAD_MESSAGE_MAX_LENGTH = 20_000;

const threadMessage = z.string().trim().min(1).max(THREAD_MESSAGE_MAX_LENGTH);

const pageContext = jsonObjectSchema.optional();

export const startThreadInput = z.object({ context: pageContext, message: threadMessage });

export type StartThreadInput = z.infer<typeof startThreadInput>;

export const threadRefInput = z.object({ threadId: z.uuid() });

export const sendThreadMessageInput = threadRefInput.extend({
  context: pageContext,
  message: threadMessage,
});

export type SendThreadMessageInput = z.infer<typeof sendThreadMessageInput>;
