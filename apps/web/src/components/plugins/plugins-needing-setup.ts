import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionInfo, PluginInfo } from "@repo/contract/plugin/plugin-schema";

/** What an object must allow for an action that `requires` each capability. */
const CAPABILITY_FLAGS = {
  delete: "canDelete",
  insert: "canInsert",
  update: "canUpdate",
} as const satisfies Record<PluginActionInfo["requires"][number], keyof CrmObject>;

/** The object capabilities a setup check looks at. */
export type ObjectCapabilities = Pick<CrmObject, "canDelete" | "canInsert" | "canUpdate">;

/** An object action that could show on this object once its plugin is set up. */
const offersObjectAction = (action: PluginActionInfo, object: ObjectCapabilities) =>
  action.target === "object" &&
  action.requires.every((capability) => object[CAPABILITY_FLAGS[capability]]);

/**
 * Enabled plugins that matter on this object but can't run yet (no AI key, no search key): ones
 * whose fields it has, or with an object action it could offer (one that, say, adds records needs
 * an object that takes inserts). Their actions are hidden until then, so this says why, and where
 * to fix it.
 */
export const pluginsNeedingSetup = (
  plugins: PluginInfo[],
  attributes: Attribute[],
  object: ObjectCapabilities,
) =>
  plugins.filter(
    (plugin) =>
      plugin.enabled &&
      plugin.status === "needs_configuration" &&
      (attributes.some((attribute) => attribute.type.startsWith(`${plugin.id}/`)) ||
        plugin.actions.some((action) => offersObjectAction(action, object))),
  );
