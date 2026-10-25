"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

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
      onError: (error) => toast.error(error.message),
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
      onError: (error) => toast.error(error.message),
      onSuccess: invalidate,
    }),
  );
};
