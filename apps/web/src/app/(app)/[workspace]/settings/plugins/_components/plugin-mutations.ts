"use client";

import { useMutation } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { BundledPluginInfo, PluginState } from "@repo/contract/plugin/plugin-schema";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/*
 * Plugin state shows up in the catalog, each plugin's page and the actions grids offer: each
 * change invalidates all three (its access's `invalidates`).
 */

/**
 * Turns a plugin on or off. Pending until the page shows the new state, so the switch never
 * flips back in between (`usePluginToggle`).
 */
const useSetPluginEnabled = () =>
  useMutation(
    orpc.plugins.setEnabled.mutationOptions({
      onSuccess: ({ plugin }) => {
        toast.success(`${plugin.name} ${plugin.state === "disabled" ? "turned off" : "turned on"}`);
      },
    }),
  );

/**
 * Saves a plugin's settings. The form shows a failure next to its button, and compares its draft
 * with the stored settings: pending until its page has them.
 */
export const useUpdatePluginSettings = () =>
  useMutation(
    orpc.plugins.updateSettings.mutationOptions({
      meta: { errorToast: false },
      onSuccess: () => {
        toast.success("Settings saved");
      },
    }),
  );

export const useSetPluginSecrets = () => useMutation(orpc.plugins.setSecrets.mutationOptions());

/** Makes the viewer's own version of a workspace plugin everyone's; its toast offers Undo. */
export const useSaveWorkspacePluginForEveryone = () => {
  const offerUndo = useUndo();
  return useMutation(
    orpc.plugins.saveForEveryone.mutationOptions({
      onSuccess: ({ activityIds, plugin }) => {
        offerUndo(`${plugin.name} saved for everyone`, activityIds);
      },
    }),
  );
};

/** A plugin's on/off state as the page shows it: the requested state while a change is on its way. */
export interface PluginToggle {
  enabled: boolean;
  pending: boolean;
  setEnabled: (enabled: boolean) => void;
  /** The plugin's state as shown: on (ready as far as the page knows) while turning on. */
  state: PluginState;
}

/** The state shown while a change to `enabled` saves. */
const requestedState = (plugin: BundledPluginInfo, enabled: boolean): PluginState => {
  if (!enabled) {
    return "disabled";
  }
  return plugin.state === "disabled" ? "enabled" : plugin.state;
};

/** Turns `plugin` on or off; `enabled` already shows the requested state while the change saves. */
export const usePluginToggle = (plugin: BundledPluginInfo): PluginToggle => {
  const workspace = useWorkspaceSlug();
  const mutation = useSetPluginEnabled();
  const requested = mutation.isPending ? mutation.variables?.enabled : undefined;
  return {
    enabled: requested ?? plugin.state !== "disabled",
    pending: mutation.isPending,
    setEnabled: (enabled) => mutation.mutate({ enabled, pluginId: plugin.id, workspace }),
    state: requested === undefined ? plugin.state : requestedState(plugin, requested),
  };
};
