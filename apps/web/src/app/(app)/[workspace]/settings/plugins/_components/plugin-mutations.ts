"use client";

import { useMutation } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { BundledPluginInfo, PluginState } from "@repo/contract/plugin/plugin-schema";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/** Pending until the page shows the new state, so the switch never flips back in between. */
const useSetPluginEnabled = () =>
  useMutation(
    orpc.plugins.setEnabled.mutationOptions({
      onSuccess: ({ plugin }) => {
        toast.success(`${plugin.name} ${plugin.state === "disabled" ? "turned off" : "turned on"}`);
      },
    }),
  );

/** Pending until the page has the stored settings, which the form compares its draft with. */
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

export interface PluginToggle {
  enabled: boolean;
  pending: boolean;
  setEnabled: (enabled: boolean) => void;
  /** The requested state while a change saves. */
  state: PluginState;
}

const requestedState = (plugin: BundledPluginInfo, enabled: boolean): PluginState => {
  if (!enabled) {
    return "disabled";
  }
  return plugin.state === "disabled" ? "enabled" : plugin.state;
};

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
