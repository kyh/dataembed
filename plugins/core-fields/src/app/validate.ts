/**
 * The first problem with a core field's draft config, said before the server would: the contract's
 * own checks of the parts it sets (a currency code, a rating's maximum, an option's name), a
 * select's options each named once, and a reference's target chosen when it is created.
 */
import type { AttributeConfigInput } from "@repo/contract/crm/attribute-schema";
import { attributeConfigPatchSchema } from "@repo/contract/crm/attribute-schema";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";

type ValidateConfig = NonNullable<FieldTypeAppBinding["validateConfig"]>;

/** The contract's check of the config's parts (all but the reference, which isn't a patch part). */
const contractIssue = (config: AttributeConfigInput): string | null => {
  const parsed = attributeConfigPatchSchema.safeParse(config);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check the field's settings.");
};

/** A currency code, or a rating's maximum. */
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
