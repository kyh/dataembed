// A leaf: agent-catalog imports the whole contract, so it can't host what the schemas share.
import { z } from "zod";

/** A schema under its optional, nullable and default wrappers. */
export const unwrapped = (schema: z.core.$ZodType): z.core.$ZodType =>
  schema instanceof z.ZodOptional ||
  schema instanceof z.ZodNullable ||
  schema instanceof z.ZodDefault
    ? unwrapped(schema.unwrap())
    : schema;
