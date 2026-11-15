"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { RefObject } from "react";
import { notifyManager, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";
import type { PluginHost } from "@repo/plugin-sdk/app";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";
import type { NotReady, QueryRead } from "@repo/plugin-sdk/read-state";
import { readStateOf } from "@repo/plugin-sdk/read-state";

import type { BoardColumn } from "./columns";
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
      group: { attributeId: groupBy.id, value: column.value },
      limit: PAGE_SIZE,
      object: object.id,
      search: query.search,
      sorts: [...query.sorts],
      timeZone: query.timeZone,
      workspace,
    }),
  });

/** Load more, while the column has pages left to read. */
interface ColumnMore {
  load: () => void;
  loading: boolean;
}

/**
 * What a column's own read shows beside the cards the board passes it. A failed refresh keeps what
 * was read (`readStateOf`); a column the board hasn't scrolled near yet reads as loading.
 */
export type ColumnPhase =
  | NotReady
  | { kind: "loaded"; more: ColumnMore | null; total: RecordPage["total"] };

export interface ColumnQuery extends QueryRead<ColumnPages> {
  fetchNextPage: () => void;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
}

export const columnPhaseOf = (query: ColumnQuery): ColumnPhase => {
  const read = readStateOf(query);
  if (read.kind !== "ready") {
    return read;
  }
  return {
    kind: "loaded",
    more: query.hasNextPage
      ? {
          load: () => {
            query.fetchNextPage();
          },
          loading: query.isFetchingNextPage,
        }
      : null,
    total: read.data.pages[0]?.total ?? null,
  };
};

export const useBoardColumn = (
  orpc: PluginHost["orpc"],
  params: ColumnListParams,
  column: Pick<BoardColumn, "value">,
  near: boolean,
): ColumnPhase => {
  const query = useInfiniteQuery({ ...columnListOptions(orpc, params, column), enabled: near });
  return columnPhaseOf(query);
};

// Latches. A margin on the page's viewport would never reach past the scroller's clip.
export const useNearScroller = (
  ref: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null>,
) => {
  const [near, setNear] = useState(false);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- an IntersectionObserver on the column within the board's scroller, until the column first comes near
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
      { root: scroller.current, rootMargin: "0px 100% 0px 100%" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, ref, scroller]);
  return near;
};

const sameData = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((data, index) => data === b[index]);

// The board drags cards between columns, so it reads every column's pages. `keys` must be
// memoized: it names what is hashed and listened to. `read` returns the same array while nothing
// changed, as useSyncExternalStore requires.
export const useColumnsData = (keys: readonly QueryKey[]): readonly (ColumnPages | undefined)[] => {
  const queryClient = useQueryClient();
  const cache = queryClient.getQueryCache();
  const hashes = useMemo(
    () => keys.map((queryKey) => queryClient.defaultQueryOptions({ queryKey }).queryHash),
    [keys, queryClient],
  );
  const latest = useRef<readonly (ColumnPages | undefined)[]>([]);
  const subscribe = useCallback(
    (notify: () => void) => {
      const watched = new Set(hashes);
      // Scheduled: the cache also speaks while a column's observer is created, during a render.
      const changed = notifyManager.batchCalls(notify);
      return cache.subscribe((event) => {
        if (event.type !== "added" && event.type !== "removed" && event.type !== "updated") {
          return;
        }
        if (watched.has(event.query.queryHash)) {
          changed();
        }
      });
    },
    [cache, hashes],
  );
  const read = useCallback(() => {
    const next = hashes.map((hash) => cache.get<ColumnPages>(hash)?.state.data);
    if (!sameData(latest.current, next)) {
      latest.current = next;
    }
    return latest.current;
  }, [cache, hashes]);
  return useSyncExternalStore(subscribe, read, read);
};
