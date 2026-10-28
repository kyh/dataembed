"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

/**
 * Plugin state shows up in the catalog, each plugin's page and the actions grids offer, so a
 * change refreshes all three.
 */
const usePluginInvalidation = () => {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.plugins.list.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.plugins.get.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.plugins.listActions.key() }),
    ]);
};

export const useSetPluginEnabled = () => {
  const invalidate = usePluginInvalidation();
  return useMutation(
    orpc.plugins.setEnabled.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: async ({ plugin }) => {
        toast.success(`${plugin.name} ${plugin.enabled ? "turned on" : "turned off"}`);
        await invalidate();
      },
    }),
  );
};

export const useUpdatePluginSettings = () => {
  const invalidate = usePluginInvalidation();
  return useMutation(
    orpc.plugins.updateSettings.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: invalidate,
    }),
  );
};

export const useSetPluginSecrets = () => {
  const invalidate = usePluginInvalidation();
  return useMutation(
    orpc.plugins.setSecrets.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: invalidate,
    }),
  );
};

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
