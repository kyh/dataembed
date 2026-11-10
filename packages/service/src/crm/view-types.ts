import { attributeRefFields } from "@repo/contract/crm/attribute-ref";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { ViewTypeSpec } from "@repo/contract/crm/view-schema";
import type { ContributionWhen } from "@repo/contract/plugin/when";
import type { DescribedViewType } from "@repo/contract/workspace/describe-schema";
import type { ViewTypeContribution } from "@repo/plugin-sdk/contributions/view-types";

import type { RegisteredContributionBase } from "../plugins/registry";

export interface RegisteredViewType extends RegisteredContributionBase, ViewTypeSpec {
  declaration: ViewTypeContribution;
  optionsSchema: JsonObject;
  when: ContributionWhen | null;
}

/** `optionsSchema`: the options' JSON Schema, as the registry checked it. */
export const toRegisteredViewType = (
  base: RegisteredContributionBase & { optionsSchema: JsonObject },
  declaration: ViewTypeContribution,
): RegisteredViewType => ({
  ...base,
  attributeRefs: attributeRefFields(declaration.options),
  declaration,
  when: declaration.when ?? null,
});

export const describeViewType = (viewType: RegisteredViewType): DescribedViewType => ({
  description: viewType.declaration.description,
  options: viewType.optionsSchema,
  title: viewType.declaration.title,
  type: viewType.id,
});
