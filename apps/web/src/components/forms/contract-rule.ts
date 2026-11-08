import { z } from "zod";

/**
 * A form field's validator from a contract rule (an input schema's field), saying `message` when
 * the typed value breaks it: zod's own messages are written for API callers, not for a form.
 */
export const contractRule = (rule: z.ZodType, message: string) =>
  z.string().refine((typed) => rule.safeParse(typed).success, message);
