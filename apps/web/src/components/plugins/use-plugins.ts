"use client";

import { useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { isBundled } from "@repo/contract/plugin/plugin-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/**
 * The bundled plugins as the app needs them: what turns view types and actions on or off (a
 * workspace plugin only adds sections). A page doesn't depend on them: while the read fails,
 * everything plugin-driven just hides instead of failing the page.
 */
export const usePluginCatalog = () => {
  const workspace = useWorkspaceSlug();
  const list = useQuery({
    ...orpc.plugins.list.queryOptions({ input: { workspace } }),
    staleTime: 60_000,
  });
  return useMemo(() => ({ plugins: list.data?.plugins.filter(isBundled) ?? [] }), [list.data]);
};

/** Actions enabled plugins offer for an object (object, records and attribute targets). */
export const useObjectActions = (objectId: string) => {
  const workspace = useWorkspaceSlug();
  const query = useQuery(
    orpc.plugins.listActions.queryOptions({
      input: { object: objectId, workspace },
      staleTime: 60_000,
    }),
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

/** Runs a plugin action and toasts its message. */
export const useRunAction = () =>
  useMutation(
    orpc.plugins.runAction.mutationOptions({
      onSuccess: (result) => {
        toast.success(result.message ?? "Done");
      },
    }),
  );
