"use client";

import { useMutation } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { BundledPluginInfo, PluginStatus } from "@repo/contract/plugin/plugin-schema";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/** Pending until the page shows the new state, so the switch never flips back in between. */
const useSetPluginEnabled = () =>
  useMutation(
    orpc.plugins.setEnabled.mutationOptions({
      onSuccess: ({ plugin: { name, status } }) => {
        toast.success(
          `${name} ${status.state === "disabled" ? "turned off" : "turned on"}`,
          status.state === "needs_configuration" ? { description: status.reason } : undefined,
        );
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

/** The stored status, or the switch on its way, never a guess at what the change will answer. */
export type ShownStatus = PluginStatus | { state: "switching"; to: "on" | "off" };

export const switchedOn = (shown: ShownStatus) =>
  shown.state === "switching" ? shown.to === "on" : shown.state !== "disabled";

export interface PluginToggle {
  setEnabled: (enabled: boolean) => void;
  shown: ShownStatus;
}

export const usePluginToggle = (plugin: BundledPluginInfo): PluginToggle => {
  const workspace = useWorkspaceSlug();
  const mutation = useSetPluginEnabled();
  const requested = mutation.isPending ? mutation.variables : undefined;
  return {
    setEnabled: (enabled) => mutation.mutate({ enabled, pluginId: plugin.id, workspace }),
    shown:
      requested === undefined
        ? plugin.status
        : { state: "switching", to: requested.enabled ? "on" : "off" },
  };
};
