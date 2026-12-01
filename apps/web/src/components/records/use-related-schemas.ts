"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { ObjectDetail } from "@repo/contract/object/object-schema";
import { useQueries } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

const loaded = (results: UseQueryResult<ObjectDetail>[]) =>
  results.flatMap((result) => (result.data ? [result.data] : []));

/**
 * The objects the fields' references point to, with their fields, as each one loads: the filter
 * menu offers their fields. One that fails to load offers none.
 */
export const useRelatedSchemas = (fields: readonly Field[]) => {
  const workspace = useWorkspaceSlug();

  const targets = [
    ...new Set(
      fields.flatMap((field) => {
        const targetId = field.config.reference?.targetObjectId;

        return field.type === "record_reference" &&
          hasLiveColumn(field) &&
          targetId !== undefined &&
          targetId !== ""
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
