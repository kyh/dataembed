// The server's checks, run before saving so the form says what is wrong first.
import { attributeConfigPatchSchema } from "@repo/contract/crm/attribute-schema";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";

import { DISTINCT_OPTIONS, distinctValues } from "../config";

type ValidateConfig = NonNullable<FieldTypeAppBinding["validateConfig"]>;

/** The contract's check of the config's parts (all but the reference, which isn't a patch part). */
export const validatePartsConfig: ValidateConfig = (config) => {
  const parsed = attributeConfigPatchSchema.safeParse(config);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check the field's settings.");
};

/** A select's options, as the server's normalizer checks them. */
export const validateOptionsConfig: ValidateConfig = (config, context) =>
  distinctValues(config.options ?? []) ? validatePartsConfig(config, context) : DISTINCT_OPTIONS;

/** A new reference names the object it links to; an existing one keeps its target. */
export const validateReferenceConfig: ValidateConfig = (config, { creating }) =>
  creating && config.reference === undefined ? "Choose the object this field links to." : null;
