import { z } from "zod";

/** A validator may answer a string or a Standard Schema issue; FieldError reads `{ message }`. */
const fieldError = z.union([
  z.string().transform((message) => ({ message })),
  z.object({ message: z.string() }),
]);

export const toFieldErrors = (errors: readonly unknown[]): { message?: string }[] =>
  errors.map((error) => {
    const parsed = fieldError.safeParse(error);
    return parsed.success ? parsed.data : {};
  });
