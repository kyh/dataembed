"use client";

import { useQueries } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

const loaded = (results: UseQueryResult<ObjectWithSchema>[]) =>
  results.flatMap((result) => (result.data ? [result.data] : []));

/**
 * The objects the fields' references point to, with their fields, as each one loads: the filter
 * menu offers their fields. One that fails to load offers none.
 */
export const useRelatedSchemas = (attributes: readonly Attribute[]) => {
  const workspace = useWorkspaceSlug();

  const targets = [
    ...new Set(
      attributes.flatMap((attribute) => {
        const targetId = attribute.config.reference?.targetObjectId;

        return attribute.type === "record_reference" && hasLiveColumn(attribute) && targetId
          ? [targetId]
          : [];
      }),
    ),
  ];

  return useQueries({
    combine: loaded,
    queries: targets.map((object) =>
      orpc.objects.get.queryOptions({ input: { object, workspace } }),
    ),
  });
};
