"use client";

import { useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { IconName } from "@repo/contract/icon";
import type { PluginActionInfo, PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { orpc } from "@/orpc/client";

/** A plugin's field type (its `fieldTypes` contribution) as the pickers and editors show it. */
export interface PluginFieldTypeInfo {
  /** Action id that computes a single cell, when the type supports running cells. */
  cellAction: string | null;
  /** JSON Schema of the type's `config.plugin`; null when it takes none. */
  config: JsonObject | null;
  description: string;
  icon: IconName;
  label: string;
  pluginId: string;
  /** Full type id, `<pluginId>/<localId>`. */
  type: string;
}

/** The field types a plugin adds; a core plugin's are the app's own types, not listed here. */
const pluginFieldTypes = (plugin: PluginInfo): PluginFieldTypeInfo[] =>
  plugin.tier === "core"
    ? []
    : plugin.contributions.flatMap((contribution) =>
        contribution.kind === "fieldTypes"
          ? [
              {
                cellAction: contribution.cellAction,
                config: contribution.config,
                description: contribution.description ?? "",
                icon: contribution.icon,
                label: contribution.title,
                pluginId: plugin.id,
                type: contribution.id,
              },
            ]
          : [],
      );

/**
 * The workspace's plugins as the app needs them. A page doesn't depend on them: while the read
 * fails, everything plugin-driven just hides instead of failing the page.
 */
export const usePluginCatalog = () => {
  const list = useQuery({ ...orpc.plugins.list.queryOptions({ input: {} }), staleTime: 60_000 });
  return useMemo(() => {
    const plugins = list.data?.plugins ?? [];
    const allFieldTypes = plugins.flatMap(pluginFieldTypes);
    const byType = new Map(allFieldTypes.map((fieldType) => [fieldType.type, fieldType]));
    const onIds = new Set(
      plugins.filter((plugin) => plugin.state !== "disabled").map((plugin) => plugin.id),
    );
    return {
      /** Field types of plugins that are on, for the "add field" type picker. */
      enabledFieldTypes: allFieldTypes.filter((fieldType) => onIds.has(fieldType.pluginId)),
      fieldTypeInfo: (type: string): PluginFieldTypeInfo | null => byType.get(type) ?? null,
      isLoaded: list.isSuccess,
      plugins,
    };
  }, [list.data, list.isSuccess]);
};

/** Actions enabled plugins offer for an object (object, records and attribute targets). */
export const useObjectActions = (objectId: string) => {
  const query = useQuery(
    orpc.plugins.listActions.queryOptions({ input: { object: objectId }, staleTime: 60_000 }),
  );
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
export const useRunAction = () =>
  useMutation(
    orpc.plugins.runAction.mutationOptions({
      onSuccess: (result) => {
        if (result.kind === "run") {
          toast.success(`${result.run.title} started`);
        } else {
          toast.success(result.message ?? "Done");
        }
      },
    }),
  );
