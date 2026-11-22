import type { ActionPlace } from "@repo/contract/action/action-offer";
import { actionOfferProblem } from "@repo/contract/action/action-offer";
import type { BundledPluginSummary } from "@repo/contract/plugin/plugin-schema";

export type ObjectCapabilities = ActionPlace["object"];

export type PluginNeedingSetup = Pick<BundledPluginSummary, "icon" | "id" | "name"> & {
  reason: string;
};

/**
 * On, not ready, and with an action on this object (on it, its records or one of its fields). An
 * unready plugin's actions are hidden, so this says why, and where to fix it.
 */
export const pluginsNeedingSetup = (
  plugins: readonly BundledPluginSummary[],
  object: ObjectCapabilities,
) =>
  plugins.flatMap(({ actions, icon, id, name, status }) =>
    status.state === "needs_configuration" &&
    actions.some((action) => actionOfferProblem(action, { object }) === null)
      ? [{ icon, id, name, reason: status.reason }]
      : [],
  );
