import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { ActionPlace } from "@repo/contract/plugin/action-offer";
import { actionOfferProblem } from "@repo/contract/plugin/action-offer";
import type { BundledPluginInfo } from "@repo/contract/plugin/plugin-schema";
import { parseContributionId } from "@repo/contract/plugin/type-id";

export type ObjectCapabilities = ActionPlace["object"];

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
      plugin.state === "needs_configuration" &&
      (attributes.some((attribute) => parseContributionId(attribute.type).pluginId === plugin.id) ||
        plugin.actions.some(
          (action) =>
            action.target === "object" &&
            actionOfferProblem(action, { attributes, object }) === null,
        )),
  );
