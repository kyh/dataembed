import { attributeRefFields } from "@repo/contract/crm/attribute-ref";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { ViewTypeSpec } from "@repo/contract/crm/view-schema";
import type { ContributionWhen } from "@repo/contract/plugin/when";
import { contributionId } from "@repo/contract/plugin/type-id";
import type { DescribedViewType } from "@repo/contract/workspace/describe-schema";
import type { ViewTypeContribution } from "@repo/plugin-sdk/contributions/view-types";
import { z } from "zod";

import type { LoadedPlugin, RegisteredContributionBase } from "../plugins/registry";

export interface RegisteredViewType extends RegisteredContributionBase, ViewTypeSpec {
  declaration: ViewTypeContribution;
  optionsSchema: JsonObject;
  when: ContributionWhen | null;
}

export const toRegisteredViewType = (
  plugin: LoadedPlugin,
  declaration: ViewTypeContribution,
): RegisteredViewType => {
  const { manifest } = plugin;
  return {
    attributeRefs: attributeRefFields(declaration.options),
    declaration,
    id: contributionId(manifest, "viewTypes", declaration.id),
    localId: declaration.id,
    optionsSchema: jsonObjectSchema.parse(z.toJSONSchema(declaration.options, { io: "input" })),
    pluginId: manifest.id,
    pluginName: manifest.name,
    rank: plugin.rank,
    tier: manifest.tier,
    when: declaration.when ?? null,
  };
};

export const describeViewType = (viewType: RegisteredViewType): DescribedViewType => ({
  description: viewType.declaration.description,
  options: viewType.optionsSchema,
  title: viewType.declaration.title,
  type: viewType.id,
});
