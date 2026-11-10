"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { ActionPlace } from "@repo/contract/plugin/action-offer";
import { actionOfferProblem } from "@repo/contract/plugin/action-offer";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { isBundled } from "@repo/contract/plugin/plugin-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/** While the read fails, everything plugin-driven hides instead of failing the page. */
export const usePluginCatalog = () => {
  const workspace = useWorkspaceSlug();
  const list = useQuery({
    ...orpc.plugins.list.queryOptions({ input: { workspace } }),
    staleTime: 60_000,
  });
  return useMemo(() => ({ plugins: list.data?.plugins.filter(isBundled) ?? [] }), [list.data]);
};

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

export const attributeActionsFor = (
  actions: readonly PluginActionInfo[],
  object: ActionPlace["object"],
  attribute: Attribute,
) =>
  actions.filter(
    (action) =>
      action.target === "attribute" &&
      actionOfferProblem(action, { attribute, attributes: [attribute], object }) === null,
  );
