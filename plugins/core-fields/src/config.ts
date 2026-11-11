// A type without a normalizer here takes no config: anything given is dropped.
import { z } from "zod";

import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { attributeConfigSchema } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_CURRENCY, DEFAULT_RATING_MAX } from "@repo/contract/crm/select-options";

/** A new option takes its name as its stored value, so a person reads a clash as a name. */
export const DISTINCT_OPTIONS = "Each option needs a different name (its stored value).";

export const distinctValues = (options: readonly { value: string }[]) =>
  new Set(options.map((option) => option.value)).size === options.length;

export const optionsConfig = attributeConfigSchema
  .refine((config) => distinctValues(config.options ?? []), DISTINCT_OPTIONS)
  .transform((config): AttributeConfig => ({ options: config.options ?? [] }));

export const currencyConfig = attributeConfigSchema.transform((config): AttributeConfig => ({
  currency: config.currency ?? DEFAULT_CURRENCY,
}));

export const ratingConfig = attributeConfigSchema.transform((config): AttributeConfig => ({
  max: config.max ?? DEFAULT_RATING_MAX,
}));

export const referenceConfig = attributeConfigSchema.transform((config, ctx): AttributeConfig => {
  if (!config.reference) {
    ctx.addIssue({
      code: "custom",
      message: "A reference needs a target object (config.reference.targetObjectId).",
    });
    return z.NEVER;
  }
  return { reference: config.reference };
});
