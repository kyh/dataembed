import { attributeRefOptions } from "@repo/contract/field/field-ref";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { ViewTypeSpec } from "@repo/contract/view/view-schema";
import type { ViewTypeContribution } from "@repo/plugin-sdk/contributions/view-types";

import type { RegisteredContributionBase } from "../plugin/registry";

export interface RegisteredViewType extends RegisteredContributionBase, ViewTypeSpec {
  declaration: ViewTypeContribution;
  optionsSchema: JsonObject;
}

/** `optionsSchema`: the options' JSON Schema, as the registry checked it. */
export const toRegisteredViewType = (
  base: RegisteredContributionBase & { optionsSchema: JsonObject },
  declaration: ViewTypeContribution,
) => ({
  ...base,
  attributeRefs: attributeRefOptions(declaration.options),
  declaration,
});

export const describeViewType = (viewType: RegisteredViewType) => ({
  description: viewType.declaration.description,
  options: viewType.optionsSchema,
  title: viewType.declaration.title,
  type: viewType.id,
});
