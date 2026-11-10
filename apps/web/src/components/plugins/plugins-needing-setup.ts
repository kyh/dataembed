import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { ActionPlace } from "@repo/contract/plugin/action-offer";
import { actionOfferProblem } from "@repo/contract/plugin/action-offer";
import type { BundledPluginInfo } from "@repo/contract/plugin/plugin-schema";

export type ObjectCapabilities = ActionPlace["object"];

export type PluginNeedingSetup = Pick<BundledPluginInfo, "icon" | "id" | "name"> & {
  reason: string;
};

/**
 * On, not ready, and with an action for this object. An unready plugin's actions are hidden, so
 * this says why, and where to fix it.
 */
export const pluginsNeedingSetup = (
  plugins: readonly BundledPluginInfo[],
  attributes: readonly Pick<Attribute, "type">[],
  object: ObjectCapabilities,
): PluginNeedingSetup[] =>
  plugins.flatMap(({ actions, icon, id, name, status }) =>
    status.state === "needs_configuration" &&
    actions.some(
      (action) =>
        action.target === "object" && actionOfferProblem(action, { attributes, object }) === null,
    )
      ? [{ icon, id, name, reason: status.reason }]
      : [],
  );
