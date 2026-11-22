"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import type { Field } from "@repo/contract/field/field-schema";
import type { ActionPlace } from "@repo/contract/action/action-offer";
import { actionOfferProblem } from "@repo/contract/action/action-offer";
import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import { isBundled } from "@repo/contract/plugin/plugin-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/** Until it's read, everything plugin-driven hides instead of failing the page. */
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
    orpc.actions.list.queryOptions({
      input: { object: objectId, workspace },
      staleTime: 60_000,
    }),
  );

  return useMemo(() => query.data?.actions ?? [], [query.data]);
};

export const fieldActionsFor = (
  actions: readonly PluginActionSummary[],
  object: ActionPlace["object"],
  field: Field,
) =>
  actions.filter(
    (action) => action.target === "field" && actionOfferProblem(action, { field, object }) === null,
  );
