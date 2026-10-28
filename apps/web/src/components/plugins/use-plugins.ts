"use client";

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { PluginActionInfo, PluginFieldTypeInfo } from "@repo/contract/plugin/plugin-schema";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

/**
 * The workspace's plugins as the app needs them. Plugin procedures are optional to the rest of
 * the UI: when they fail (not configured, not built yet) everything plugin-driven just hides.
 */
export const usePluginCatalog = () => {
  const list = useQuery({
    ...orpc.plugins.list.queryOptions({ input: {} }),
    retry: false,
    staleTime: 60_000,
  });
  return useMemo(() => {
    const plugins = list.data?.plugins ?? [];
    const allFieldTypes = plugins.flatMap((plugin) => plugin.fieldTypes);
    const byType = new Map(allFieldTypes.map((fieldType) => [fieldType.type, fieldType]));
    const enabledIds = new Set(
      plugins.filter((plugin) => plugin.enabled).map((plugin) => plugin.id),
    );
    return {
      /** Field types of enabled plugins, for the "add field" type picker. */
      enabledFieldTypes: allFieldTypes.filter((fieldType) => enabledIds.has(fieldType.pluginId)),
      fieldTypeInfo: (type: string): PluginFieldTypeInfo | null => byType.get(type) ?? null,
      isLoaded: list.isSuccess,
      plugins,
    };
  }, [list.data, list.isSuccess]);
};

/** Actions enabled plugins offer for an object (object, records and attribute targets). */
export const useObjectActions = (objectId: string | null) => {
  const query = useQuery({
    ...orpc.plugins.listActions.queryOptions({ input: { object: objectId ?? "" } }),
    enabled: objectId !== null,
    retry: false,
    staleTime: 60_000,
  });
  return useMemo(() => query.data?.actions ?? [], [query.data]);
};

/** Whether an `attribute`/`records` action applies, given the types it declares (empty = any). */
export const actionAppliesTo = (action: PluginActionInfo, types: readonly string[]): boolean =>
  action.attributeTypes.length === 0 || action.attributeTypes.some((type) => types.includes(type));

export const attributeActionsFor = (actions: PluginActionInfo[], attribute: Attribute) =>
  actions.filter(
    (action) => action.target === "attribute" && actionAppliesTo(action, [attribute.type]),
  );

/**
 * Runs a plugin action. A quick action toasts its message; a long one starts a run, which the
 * object's run indicator picks up.
 */
export const useRunAction = () => {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.plugins.runAction.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: async (result) => {
        if (result.kind === "run") {
          toast.success(`${result.run.title} started`);
        } else {
          toast.success(result.message ?? "Done");
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.runs.list.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.records.list.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.records.get.key() }),
        ]);
      },
    }),
  );
};
