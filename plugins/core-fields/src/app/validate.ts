// The server's checks, run before saving so the form says what is wrong first.
import type { AttributeConfigInput } from "@repo/contract/crm/attribute-schema";
import { attributeConfigPatchSchema } from "@repo/contract/crm/attribute-schema";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";

type ValidateConfig = NonNullable<FieldTypeAppBinding["validateConfig"]>;

/** The contract's check of the config's parts (all but the reference, which isn't a patch part). */
const contractIssue = (config: AttributeConfigInput): string | null => {
  const parsed = attributeConfigPatchSchema.safeParse(config);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check the field's settings.");
};

export const validatePartsConfig: ValidateConfig = (config) => contractIssue(config);

/** A select's options: each named once (new options take their name as their value). */
export const validateOptionsConfig: ValidateConfig = (config) => {
  const values = (config.options ?? []).map((option) => option.value);
  return new Set(values).size === values.length
    ? contractIssue(config)
    : "Each option needs a different name.";
};

/** A new reference names the object it links to; an existing one keeps its target. */
export const validateReferenceConfig: ValidateConfig = (config, { creating }) =>
  creating && config.reference === undefined ? "Choose the object this field links to." : null;
