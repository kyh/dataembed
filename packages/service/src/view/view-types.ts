import type { JsonObject } from "@repo/contract/value/value-schema";
import type { ViewTypeSpec } from "@repo/contract/view/view-schema";
import type { ViewTypeContribution } from "@repo/plugin-sdk/manifest";

import type { RegisteredContributionBase } from "../plugin/registry.ts";

export interface RegisteredViewType extends RegisteredContributionBase, ViewTypeSpec {
  declaration: ViewTypeContribution;
  optionsSchema: JsonObject;
}

export const describeViewType = (viewType: RegisteredViewType) => ({
  description: viewType.declaration.description,
  options: viewType.optionsSchema,
  title: viewType.declaration.title,
  type: viewType.id,
});
