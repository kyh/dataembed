/**
 * View types as the service resolves them (`registry.viewTypes`): a plugin's declaration with its
 * options' JSON Schema and the options that name attributes, read once when the registry loads.
 */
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
  /** JSON Schema (input side) of the options a view of this type takes. */
  optionsSchema: JsonObject;
  when: ContributionWhen | null;
}

/** A declared view type, resolved: throws when its options have no JSON Schema (the registry says why). */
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

/** A view type as `workspace_describe` tells agents: what `views_create` takes as `type` and `options`. */
export const describeViewType = (viewType: RegisteredViewType): DescribedViewType => ({
  description: viewType.declaration.description,
  options: viewType.optionsSchema,
  title: viewType.declaration.title,
  type: viewType.id,
});
