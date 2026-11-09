"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { RefObject } from "react";
import { notifyManager, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";
import type { PluginHost } from "@repo/plugin-sdk/app";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";

import type { BoardColumn } from "./columns";
import { groupOf } from "./columns";
import type { ColumnPages } from "./move";

const PAGE_SIZE = 25;

export interface ColumnListParams {
  attributeIds: readonly string[];
  groupBy: Pick<Attribute, "id">;
  object: Pick<CrmObject, "id">;
  query: ViewQuery;
  workspace: string;
}

export const columnListOptions = (
  orpc: PluginHost["orpc"],
  { attributeIds, groupBy, object, query, workspace }: ColumnListParams,
  column: Pick<BoardColumn, "value">,
) =>
  orpc.records.list.infiniteOptions({
    getNextPageParam: (last: RecordPage) => last.nextCursor ?? undefined,
    initialPageParam: undefined,
    input: (cursor: string | undefined) => ({
      attributeIds: [...attributeIds],
      cursor,
      filter: query.filter,
      group: groupOf(groupBy, column),
      limit: PAGE_SIZE,
      object: object.id,
      search: query.search,
      sorts: [...query.sorts],
      timeZone: query.timeZone,
      workspace,
    }),
  });

export const useBoardColumn = (
  orpc: PluginHost["orpc"],
  params: ColumnListParams,
  column: Pick<BoardColumn, "value">,
  near: boolean,
) => useInfiniteQuery({ ...columnListOptions(orpc, params, column), enabled: near });

// Latches: a column reads its records once it is within a screen's width of the viewport.
export const useNearViewport = (ref: RefObject<HTMLElement | null>) => {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || near) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
        }
      },
      { rootMargin: "0px 100% 0px 100%" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, ref]);
  return near;
};

const sameData = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((data, index) => data === b[index]);

// The board drags cards between columns, so it reads every column's pages. `read` returns the
// same array while nothing changed, as useSyncExternalStore requires.
export const useColumnsData = (keys: readonly QueryKey[]): readonly (ColumnPages | undefined)[] => {
  const queryClient = useQueryClient();
  const latest = useRef<readonly (ColumnPages | undefined)[]>([]);
  const subscribe = useCallback(
    // Scheduled: the cache also speaks while a column's observer is created, during a render.
    (notify: () => void) => queryClient.getQueryCache().subscribe(notifyManager.batchCalls(notify)),
    [queryClient],
  );
  const read = useCallback(() => {
    const next = keys.map((key) => queryClient.getQueryData<ColumnPages>(key));
    if (!sameData(latest.current, next)) {
      latest.current = next;
    }
    return latest.current;
  }, [keys, queryClient]);
  return useSyncExternalStore(subscribe, read, read);
};
