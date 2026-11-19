"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type {
  AggregateRecordsInput,
  AggregateRecordsQuery,
  AggregateResult,
} from "@repo/contract/record/aggregate-schema";
import { aggregateRecordsInput } from "@repo/contract/record/aggregate-schema";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { joinReads, readStateOf, unreadable } from "@repo/plugin-sdk/read-state";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/** What `records.aggregate` answered, with the fields of its object that label and format it. */
export interface AggregateAnswer {
  attributes: readonly Attribute[];
  input: AggregateRecordsInput;
  result: AggregateResult;
}

export type Aggregate = ReadState<AggregateAnswer>;

/**
 * Reads `records.aggregate` as the viewer. An input that doesn't parse (a stored view's) is
 * unavailable, saying why; a read that fails offers Try again.
 */
export const useAggregate = (query: AggregateRecordsQuery) => {
  const workspace = useWorkspaceSlug();
  const parsed = aggregateRecordsInput.safeParse(query);
  const input = parsed.success ? parsed.data : null;

  const result = readStateOf(
    useQuery(
      orpc.records.aggregate.queryOptions({ input: input ? { ...input, workspace } : skipToken }),
    ),
  );

  const schema = readStateOf(
    useQuery(
      orpc.objects.get.queryOptions({
        input: input ? { object: input.object, workspace } : skipToken,
      }),
    ),
  );

  if (!parsed.success) {
    return unreadable(z.prettifyError(parsed.error));
  }

  return joinReads(result, schema, (answer, { attributes }) => ({
    data: { attributes, input: parsed.data, result: answer },
    kind: "ready",
  })) satisfies Aggregate;
};
