import { fieldConfigPatchSchema } from "@repo/contract/field/field-schema";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";

import { DISTINCT_OPTIONS, distinctValues } from "../config.ts";

type ValidateConfig = NonNullable<FieldTypeAppBinding["validateConfig"]>;

/** The contract's check of the config's parts (all but the reference, which isn't a patch part). */
export const validatePartsConfig: ValidateConfig = (config) => {
  const parsed = fieldConfigPatchSchema.safeParse(config);

  return parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check the field's settings.");
};

/** A select's options, as the server's normalizer checks them. */
export const validateOptionsConfig: ValidateConfig = (config) =>
  distinctValues(config.options ?? []) ? validatePartsConfig(config) : DISTINCT_OPTIONS;
