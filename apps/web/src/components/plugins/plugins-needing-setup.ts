import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { BundledPluginInfo, PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { isNotReady } from "@repo/contract/plugin/plugin-schema";
import { parseContributionId } from "@repo/contract/plugin/type-id";

const CAPABILITY_FLAGS = {
  delete: "canDelete",
  insert: "canInsert",
  update: "canUpdate",
} as const satisfies Record<PluginActionInfo["requires"][number], keyof CrmObject>;

export type ObjectCapabilities = Pick<CrmObject, "canDelete" | "canInsert" | "canUpdate">;

/** Mirrors the server's rule (`offeredActions` in the plugin runtime). */
const offersObjectAction = (
  action: PluginActionInfo,
  object: ObjectCapabilities,
  attributes: readonly Pick<Attribute, "type">[],
) =>
  action.target === "object" &&
  action.requires.every((capability) => object[CAPABILITY_FLAGS[capability]]) &&
  (action.attributeTypes.length === 0 ||
    attributes.some((attribute) => action.attributeTypes.includes(attribute.type)));

/**
 * On, not ready, and relevant to this object. An unready plugin's actions are hidden, so this says
 * why, and where to fix it.
 */
export const pluginsNeedingSetup = (
  plugins: readonly BundledPluginInfo[],
  attributes: readonly Pick<Attribute, "type">[],
  object: ObjectCapabilities,
) =>
  plugins.filter(
    (plugin) =>
      isNotReady(plugin.state) &&
      (attributes.some((attribute) => parseContributionId(attribute.type).pluginId === plugin.id) ||
        plugin.actions.some((action) => offersObjectAction(action, object, attributes))),
  );
