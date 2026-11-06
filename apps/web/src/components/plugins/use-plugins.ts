"use client";

import { useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { orpc } from "@/orpc/client";

/**
 * The workspace's plugins as the app needs them. A page doesn't depend on them: while the read
 * fails, everything plugin-driven just hides instead of failing the page.
 */
export const usePluginCatalog = () => {
  const list = useQuery({ ...orpc.plugins.list.queryOptions({ input: {} }), staleTime: 60_000 });
  return useMemo(() => ({ plugins: list.data?.plugins ?? [] }), [list.data]);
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
