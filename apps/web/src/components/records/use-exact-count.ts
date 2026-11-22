"use client";

import { useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";

import type { RecordTotal } from "@repo/contract/record/record-schema";
import type { GridRowsStatus } from "@repo/datagrid/lib/data-grid-rows-status";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import type { ObjectViewQuery } from "./use-record-list";

/**
 * The exact count of a view's records, read through `records.aggregate` once asked for: a list's
 * own total is an estimate without a filter and stops at a cap with one. Asked for one query, it
 * holds for that query alone; a write's `invalidates` reads it again.
 */
export const useExactCount = (query: ObjectViewQuery, status: GridRowsStatus) => {
  const workspace = useWorkspaceSlug();
  const key = JSON.stringify([query.object, query.filter, query.search, query.timeZone]);
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const asked = askedFor === key;

  const counted = useQuery(
    orpc.records.aggregate.queryOptions({
      input: asked
        ? {
            filter: query.filter,
            measures: [{ fn: "count" }],
            object: query.object,
            search: query.search,
            timeZone: query.timeZone,
            workspace,
          }
        : skipToken,
    }),
  );

  const [group] = asked ? (counted.data?.groups ?? []) : [];
  const [value] = group?.values ?? [];

  const total =
    value === undefined || value === null
      ? null
      : ({ count: Number(value), kind: "exact" } satisfies RecordTotal);

  const counts = total !== null && (status.kind === "ready" || status.kind === "replacing");

  return {
    offer: {
      counting: asked && counted.isFetching,
      failed: asked && counted.isError && !counted.isFetching,
      onCount: () => {
        if (asked) {
          void counted.refetch();
        } else {
          setAskedFor(key);
        }
      },
    },
    status: counts ? { ...status, total } : status,
    total,
  };
};
