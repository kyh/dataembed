/** What the fill actions take, shared by the actions and the fill form (client-safe). */
import { z } from "zod";

import { aiFillConfigSchema } from "@repo/contract/crm/attribute-schema";
import { attributeRefSchema } from "@repo/contract/crm/ref-schema";

const promptInput = aiFillConfigSchema.shape.prompt
  .optional()
  .describe("What to write in the field for each record; when left out, the field's saved prompt");

export const fillColumnInput = z.object({
  onlyEmpty: z
    .boolean()
    .default(true)
    .describe("Fill only the records whose value is empty (the default); false rewrites them all"),
  prompt: promptInput,
});

export const fillRecordsInput = z.object({
  attribute: attributeRefSchema.describe("The field to fill: its id, slug or label"),
  prompt: promptInput,
});
