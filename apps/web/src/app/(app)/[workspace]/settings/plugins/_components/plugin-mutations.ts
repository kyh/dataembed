"use client";

import { useMutation } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { orpc } from "@/orpc/client";
import { readsRefreshed } from "@/orpc/mutation-effects";

/*
 * Plugin state shows up in the catalog, each plugin's page and the actions grids offer: each
 * change's effects refresh all three (`mutation-effects.ts`).
 */

/** The plugin as the catalog and its own page show it. */
const PLUGIN_PAGES = [orpc.plugins.list.key(), orpc.plugins.get.key()];

/**
 * Turns a plugin on or off. Pending until the page shows the new state, so the switch never
 * flips back in between (`usePluginToggle`).
 */
const useSetPluginEnabled = () =>
  useMutation(
    orpc.plugins.setEnabled.mutationOptions({
      onSettled: (_answer, error, _input, _onMutateResult, { client }) =>
        error === null ? readsRefreshed(client, PLUGIN_PAGES) : undefined,
      onSuccess: ({ plugin }) => {
        toast.success(`${plugin.name} ${plugin.enabled ? "turned on" : "turned off"}`);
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
      onSettled: (_answer, error, _input, _onMutateResult, { client }) =>
        error === null ? readsRefreshed(client, [orpc.plugins.get.key()]) : undefined,
    }),
  );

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
