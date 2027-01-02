"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { DataRecord, ListRecordsInput } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { recordHref } from "@repo/contract/workspace/workspace-paths";
import { useHost } from "@repo/plugin-sdk/app";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";
import { nextPageOf, readStateOf } from "@repo/plugin-sdk/read-state";
import { recordListOptions, usePendingValues, withPendingValues } from "@repo/plugin-sdk/records";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo } from "react";

const PAGE_SIZE = 200;
const DOTS_AT_ONCE = 1000;

const NO_RECORDS: readonly DataRecord[] = [];

/**
 * A view's records to draw as dots, with only the fields drawn: the first thousand on their own,
 * more when asked for.
 */
export const useViewDots = ({
  cardFields,
  dateRange,
  drawnFields = [],
  object,
  objectFields,
  query,
}: {
  dateRange?: ListRecordsInput["dateRange"];
  /** What a dot's card says, in order. */
  cardFields: readonly Field[];
  /** What else places it. */
  drawnFields?: readonly Field[];
  object: DataObject;
  objectFields: readonly Field[];
  query: ViewQuery;
}) => {
  const { fields: formats, navigate, orpc, slug } = useHost();
  const pending = usePendingValues(orpc, { object: object.id, workspace: slug });

  const list = useInfiniteQuery({
    ...recordListOptions(orpc, {
      ...query,
      dateRange,
      fields: [...cardFields, ...drawnFields].map(({ id }) => id),
      limit: PAGE_SIZE,
      object: object.id,
      workspace: slug,
    }),
    placeholderData: keepPreviousData,
  });

  const read = readStateOf(list);
  const pages = read.kind === "ready" ? read.data.pages : undefined;

  const records = useMemo(
    () =>
      pages?.flatMap((page) => page.records.map((record) => withPendingValues(record, pending))) ??
      NO_RECORDS,
    [pages, pending],
  );

  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = list;

  const filling =
    read.kind === "ready" && hasNextPage && !isFetchNextPageError && records.length < DOTS_AT_ONCE;

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the list's pages: reads the next one as each lands, until there are enough dots
  useEffect(() => {
    if (filling && !isFetching) {
      void fetchNextPage();
    }
  }, [fetchNextPage, filling, isFetching]);

  const byId = useMemo(() => new Map(records.map((record) => [record.id, record])), [records]);

  const titleOf = useCallback(
    (record: DataRecord) =>
      recordTitle(object, objectFields, record.values, (field, value) =>
        formats.format(field, value),
      ),
    [formats, object, objectFields],
  );

  return {
    describe: (id: string) =>
      cardFields.flatMap((field) => {
        const value = formats.format(field, byId.get(id)?.values[field.id]);

        return value === "" ? [] : [{ label: field.label, value }];
      }),
    filling,
    more: nextPageOf(list),
    handleOpen: (id: string) => {
      if (object.keyColumns !== null) {
        navigate(recordHref(slug, object.slug, id));
      }
    },
    read,
    records,
    titleOf,
    total: pages?.[0]?.total ?? null,
  };
};

export type ViewDots = ReturnType<typeof useViewDots>;
