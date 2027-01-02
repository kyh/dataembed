"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";
import { mergeReferenceLabels } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { useHost } from "@repo/plugin-sdk/app";
import type { FieldSaveResult } from "@repo/plugin-sdk/contributions/panels";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";
import { nextPageOf, readStateOf } from "@repo/plugin-sdk/read-state";
import {
  inRecordPages,
  recordListOptions,
  storeRecords,
  usePendingValues,
  withPendingValues,
} from "@repo/plugin-sdk/records";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo, useState } from "react";

import type { QueuePlace } from "./queue.ts";
import { queueIndexOf, queueStep } from "./queue.ts";

const PAGE_SIZE = 100;
const READ_AHEAD = 10;

const NO_RECORDS: readonly DataRecord[] = [];

/**
 * The view's records and the one the person is on. A record whose change takes it out of the view
 * leaves the queue, and what took its place shows.
 */
export const useQueue = ({ object, query }: { object: DataObject; query: ViewQuery }) => {
  const { offerUndo, orpc, slug } = useHost();
  const queryClient = useQueryClient();
  const [place, setPlace] = useState<QueuePlace | null>(null);

  const options = recordListOptions(orpc, {
    ...query,
    limit: PAGE_SIZE,
    object: object.id,
    workspace: slug,
  });

  const list = useInfiniteQuery({ ...options, placeholderData: keepPreviousData });
  const pending = usePendingValues(orpc, { object: object.id, workspace: slug });
  const read = readStateOf(list);
  const pages = read.kind === "ready" ? read.data.pages : undefined;

  const records = useMemo(
    () =>
      pages?.flatMap((page) => page.records.map((record) => withPendingValues(record, pending))) ??
      NO_RECORDS,
    [pages, pending],
  );

  const referenceLabels = useMemo(() => mergeReferenceLabels(pages ?? []), [pages]);
  const index = queueIndexOf(records, place);
  const more = nextPageOf(list);

  const { mutateAsync } = useMutation(
    orpc.records.update.mutationOptions({
      onSuccess: ({ records: stored }) => {
        storeRecords(queryClient, options.queryKey, inRecordPages, stored);
      },
    }),
  );

  const save = async (recordId: string, field: Field, value: JsonValue, saved: string) => {
    try {
      const { activityIds } = await mutateAsync({
        object: object.id,
        records: [{ recordId, values: { [field.id]: value } }],
        workspace: slug,
      });

      offerUndo(saved, activityIds);

      return { kind: "saved" } satisfies FieldSaveResult;
    } catch (error) {
      return {
        kind: "refused",
        reason: error instanceof Error ? error.message : "The save failed",
      } satisfies FieldSaveResult;
    }
  };

  const goTo = (next: number) => {
    const record = records[next];

    if (record) {
      setPlace({ id: record.id, index: next });
    }
  };

  const step = (by: -1 | 1) => {
    setPlace(queueStep(records, index, by));

    if (by === 1 && index + READ_AHEAD >= records.length && more.kind === "available") {
      more.load();
    }
  };

  return {
    goTo,
    index,
    more,
    read,
    record: records[index],
    records,
    referenceLabels,
    save,
    step,
    total: pages?.[0]?.total ?? null,
  };
};

export type Queue = ReturnType<typeof useQueue>;
