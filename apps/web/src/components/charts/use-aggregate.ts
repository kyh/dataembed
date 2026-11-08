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
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

export type Aggregate =
  | { status: "pending" }
  | { reason: string; status: "unavailable" }
  | {
      attributes: readonly Attribute[];
      input: AggregateRecordsInput;
      result: AggregateResult;
      status: "ready";
    };

/**
 * Reads `records.aggregate` as the viewer, with the fields of its object that label and format
 * what it answers. An input that doesn't parse (a plugin's) is unavailable, saying why.
 */
export const useAggregate = (query: AggregateRecordsQuery): Aggregate => {
  const workspace = useWorkspaceSlug();
  const parsed = aggregateRecordsInput.safeParse(query);
  const input = parsed.success ? parsed.data : null;
  const result = useQuery(
    orpc.records.aggregate.queryOptions({ input: input ? { ...input, workspace } : skipToken }),
  );
  const schema = useQuery(
    orpc.objects.get.queryOptions({
      input: input ? { object: input.object, workspace } : skipToken,
    }),
  );
  if (!parsed.success) {
    return { reason: z.prettifyError(parsed.error), status: "unavailable" };
  }
  if (result.isError || schema.isError) {
    return {
      reason: (result.error ?? schema.error)?.message ?? "Couldn't load",
      status: "unavailable",
    };
  }
  if (!result.isSuccess || !schema.isSuccess) {
    return { status: "pending" };
  }
  return {
    attributes: schema.data.attributes,
    input: parsed.data,
    result: result.data,
    status: "ready",
  };
};
