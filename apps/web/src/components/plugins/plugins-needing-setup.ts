import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { BundledPluginInfo, PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { isNotReady } from "@repo/contract/plugin/plugin-schema";
import { parseContributionId } from "@repo/contract/plugin/type-id";

/** What an object must allow for an action that `requires` each capability. */
const CAPABILITY_FLAGS = {
  delete: "canDelete",
  insert: "canInsert",
  update: "canUpdate",
} as const satisfies Record<PluginActionInfo["requires"][number], keyof CrmObject>;

/** The object capabilities a setup check looks at. */
export type ObjectCapabilities = Pick<CrmObject, "canDelete" | "canInsert" | "canUpdate">;

/**
 * An object action that could show on this object once its plugin is set up, by the server's own
 * rule (`offeredActions` in the plugin runtime): the object allows everything it requires, and
 * has an attribute of one of its types when it names any.
 */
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
 * Plugins that are on and matter on this object but aren't ready (no AI key, no search key, or a
 * check that failed): ones whose fields it has, or with an object action it could offer (one that,
 * say, adds records needs an object that takes inserts; one for AI fields needs an AI field). One
 * that lacks something has its actions hidden until then, so this says why, and where to fix it.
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
