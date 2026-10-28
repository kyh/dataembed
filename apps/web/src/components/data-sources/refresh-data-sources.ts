"use client";

import { matchQuery } from "@tanstack/react-query";
import type { Query, QueryClient } from "@tanstack/react-query";

import { invalidateObjectSchema } from "@/components/fields/use-attribute-mutations";
import { orpc } from "@/orpc/react";

/**
 * After a data source changed (connected, edited, synced, its tables imported, disconnected): the
 * sources and their tables, the workspace's counts, and every object it may have changed (new
 * objects and columns, whether records take inserts and updates).
 *
 * `deleted` names a source just disconnected. Its own reads would only answer NOT_FOUND now: a
 * read in flight is cancelled, and they are marked stale but not refetched. They aren't removed:
 * its page still reads them until the list opens, and a suspense query left with no data would
 * fetch again and throw.
 */
export const refreshDataSources = async (
  queryClient: QueryClient,
  { deleted }: { deleted?: string } = {},
) => {
  const gone =
    deleted === undefined
      ? []
      : [
          orpc.dataSources.get.queryKey({ input: { dataSource: deleted } }),
          orpc.dataSources.introspect.queryKey({ input: { dataSource: deleted } }),
        ];
  const kept = (query: Query) =>
    !gone.some((queryKey) => matchQuery({ exact: true, queryKey }, query));
  await Promise.all(gone.map((queryKey) => queryClient.cancelQueries({ exact: true, queryKey })));
  await Promise.all([
    ...gone.map((queryKey) =>
      queryClient.invalidateQueries({ exact: true, queryKey, refetchType: "none" }),
    ),
    queryClient.invalidateQueries({ queryKey: orpc.dataSources.list.key() }),
    queryClient.invalidateQueries({ predicate: kept, queryKey: orpc.dataSources.get.key() }),
    queryClient.invalidateQueries({ predicate: kept, queryKey: orpc.dataSources.introspect.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
    invalidateObjectSchema(queryClient),
  ]);
};
