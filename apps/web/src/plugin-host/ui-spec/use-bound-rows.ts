"use client";

import type { Field } from "@repo/contract/field/field-schema";
import {
  rowsAnswerOf,
  rowsOfAggregate,
  rowsOfRecords,
  rowsOfSql,
} from "@repo/contract/plugin/spec-rows";
import type { SpecRows } from "@repo/contract/plugin/spec-rows";
import {
  aggregateRecordsInput,
  aggregateResultSchema,
} from "@repo/contract/record/aggregate-schema";
import { crmRecordSchema, referenceLabelsSchema } from "@repo/contract/record/record-schema";
import { sqlResultSchema } from "@repo/contract/sql/sql-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isJsonObject, isText } from "@repo/contract/value/value-schema";
import { useHost } from "@repo/plugin-sdk/app";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { joinReads, readStateOf, unreadable } from "@repo/plugin-sdk/read-state";
import { skipToken, useQuery } from "@tanstack/react-query";
import { z } from "zod";

import type { Aggregate } from "#/components/charts/use-aggregate.ts";
import { orpc } from "#/orpc/client.ts";

import type { BindingState } from "./use-spec-data.ts";
import { useBindings } from "./use-spec-data.ts";

const offReason = (key: string) => `${key} reads the period before, and Compare is off`;

const useBoundObject = (key: string, binding: BindingState) => {
  const { slug } = useHost();
  const named = binding.status === "readable" ? binding.input.object : undefined;
  const object = named !== undefined && isText(named) ? named : null;

  const read = readStateOf(
    useQuery(
      orpc.objects.get.queryOptions({
        input: object === null ? skipToken : { object, workspace: slug },
      }),
    ),
  );

  return object === null
    ? unreadable(`${key} names its object (a slug, or { "$context": "object" })`)
    : read;
};

/** A records.aggregate binding's answer with the input it was read with and its object's fields. */
export const useBoundAggregate = (key: string) => {
  const binding = useBindings()(key);
  const object = useBoundObject(key, binding);

  if (binding.status === "unavailable") {
    return unreadable(binding.reason);
  }

  if (binding.status === "off") {
    return unreadable(offReason(key));
  }

  const input = aggregateRecordsInput.safeParse(binding.input);

  return joinReads(binding.read, object, (answer, { fields }) => {
    const result = aggregateResultSchema.safeParse(answer);

    return input.success && result.success
      ? { data: { fields, input: input.data, result: result.data }, kind: "ready" }
      : unreadable(`${key} isn't an aggregate of records`);
  }) satisfies Aggregate;
};

const recordPageSchema = z.object({
  nextCursor: z.string().nullable().default(null),
  records: z.array(crmRecordSchema),
  referenceLabels: referenceLabelsSchema.default({}),
});

const oneRecordSchema = z.object({
  record: crmRecordSchema,
  referenceLabels: referenceLabelsSchema.default({}),
});

const useRecordBinding = <T extends object>(
  key: string,
  schema: z.ZodType<T>,
  expected: string,
) => {
  const binding = useBindings()(key);
  const object = useBoundObject(key, binding);

  if (binding.status !== "readable") {
    return unreadable(binding.status === "off" ? offReason(key) : binding.reason);
  }

  return joinReads(binding.read, object, (answer, { fields, object: crmObject }) => {
    const parsed = schema.safeParse(answer);

    return parsed.success
      ? { data: { fields, object: crmObject, ...parsed.data }, kind: "ready" }
      : unreadable(`${key} isn't ${expected}`);
  });
};

export const useBoundRecord = (key: string) => useRecordBinding(key, oneRecordSchema, "one record");

export const useBoundRecords = (key: string) =>
  useRecordBinding(key, recordPageSchema, "a page of records");

interface CachedRows {
  rows: SpecRows;
  with: readonly unknown[];
}

const rowsCache = new WeakMap<object, CachedRows>();

const cachedRows = (answer: JsonValue, using: readonly unknown[], build: () => SpecRows) => {
  if (answer === null || !(isJsonObject(answer) || Array.isArray(answer))) {
    return build();
  }

  const cached = rowsCache.get(answer);

  if (
    cached !== undefined &&
    cached.with.length === using.length &&
    cached.with.every((value, index) => value === using[index])
  ) {
    return cached.rows;
  }

  const rows = build();

  rowsCache.set(answer, { rows, with: using });

  return rows;
};

const sqlRowsOf = (key: string, answer: JsonValue) => {
  const result = sqlResultSchema.safeParse(answer);

  return result.success
    ? ({
        data: cachedRows(answer, [], () => rowsOfSql(result.data)),
        kind: "ready",
      } satisfies ReadState<SpecRows>)
    : unreadable(`${key} isn't a query's rows`);
};

/**
 * What a rows binding answered, as rows by column: a query's, an aggregate's groups or a page of
 * records. Off (its period before, while Compare is off) reads as null.
 */
export const useBoundRows = (key: string) => {
  const binding = useBindings()(key);
  const { format } = useHost().fields;
  const records = binding.status === "readable" && binding.procedure.startsWith("records.");
  const object = useBoundObject(key, records ? binding : { status: "off" });

  if (binding.status === "unavailable") {
    return unreadable(binding.reason);
  }

  if (binding.status === "off") {
    return { data: null, kind: "ready" } satisfies ReadState<SpecRows | null>;
  }

  switch (binding.procedure) {
    case "sql.query":
    case "savedQueries.run": {
      return binding.read.kind === "ready" ? sqlRowsOf(key, binding.read.data) : binding.read;
    }

    case "records.aggregate": {
      const input = aggregateRecordsInput.safeParse(binding.input);

      return joinReads(binding.read, object, (answer, { fields }) => {
        const result = aggregateResultSchema.safeParse(answer);

        return input.success && result.success
          ? {
              data: cachedRows(answer, [fields, format], () =>
                rowsOfAggregate(result.data, { fields, format, ...input.data }),
              ),
              kind: "ready",
            }
          : unreadable(`${key} isn't an aggregate of records`);
      }) satisfies ReadState<SpecRows | null>;
    }

    case "records.list": {
      return joinReads(binding.read, object, (answer, { fields }) => {
        const page = recordPageSchema.safeParse(answer);

        return page.success
          ? {
              data: cachedRows(answer, [fields, format], () =>
                rowsOfRecords(page.data.records, {
                  fields,
                  format,
                  referenceLabels: page.data.referenceLabels,
                  truncated: page.data.nextCursor !== null,
                }),
              ),
              kind: "ready",
            }
          : unreadable(`${key} isn't a page of records`);
      }) satisfies ReadState<SpecRows | null>;
    }

    default: {
      return unreadable(
        `${key} must be a rows binding: sql.query, savedQueries.run, records.aggregate or records.list`,
      );
    }
  }
};

const NO_FIELDS = {
  fields: [],
  format: (_field: Field, value: JsonValue) => (isText(value) ? value : JSON.stringify(value)),
};

/**
 * The answer a dataRef's path reads: a query's (or an aggregate's, by its refs as written) rows by
 * column under `rows`, beside what else it answered; any other read's answer as it came.
 */
export const answerOf = (procedure: string, input: JsonValue, answer: JsonValue) => {
  if (procedure === "sql.query" || procedure === "savedQueries.run") {
    const result = sqlResultSchema.safeParse(answer);

    return result.success ? rowsAnswerOf(rowsOfSql(result.data)) : answer;
  }

  if (procedure === "records.aggregate") {
    const parsed = aggregateRecordsInput.safeParse(input);
    const result = aggregateResultSchema.safeParse(answer);

    return parsed.success && result.success
      ? {
          ...result.data,
          ...rowsAnswerOf(rowsOfAggregate(result.data, { ...NO_FIELDS, ...parsed.data })),
        }
      : answer;
  }

  return answer;
};
