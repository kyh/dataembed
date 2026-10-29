"use client";

import { useMutation } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { orpc } from "@/orpc/client";

/*
 * Plugin state shows up in the catalog, each plugin's page and the actions grids offer: each
 * change's effects refresh all three (`mutation-effects.ts`).
 */

const useSetPluginEnabled = () =>
  useMutation(
    orpc.plugins.setEnabled.mutationOptions({
      onSuccess: ({ plugin }) => {
        toast.success(`${plugin.name} ${plugin.enabled ? "turned on" : "turned off"}`);
      },
    }),
  );

export const useUpdatePluginSettings = () =>
  useMutation(orpc.plugins.updateSettings.mutationOptions());

export const useSetPluginSecrets = () => useMutation(orpc.plugins.setSecrets.mutationOptions());

/** A plugin's on/off state as the page shows it: the requested state while a change is on its way. */
export interface PluginToggle {
  enabled: boolean;
  pending: boolean;
  setEnabled: (enabled: boolean) => void;
}

/** Turns `plugin` on or off; `enabled` already shows the requested state while the change saves. */
export const usePluginToggle = (plugin: PluginInfo): PluginToggle => {
  const mutation = useSetPluginEnabled();
  return {
    enabled: mutation.isPending ? (mutation.variables?.enabled ?? plugin.enabled) : plugin.enabled,
    pending: mutation.isPending,
    setEnabled: (enabled) => mutation.mutate({ enabled, pluginId: plugin.id }),
  };
};
