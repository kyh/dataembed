"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { FilterCondition } from "@repo/contract/filter/filter-schema";
import type {
  AggregateGrouping,
  AggregateKey,
  AggregateResult,
} from "@repo/contract/record/aggregate-schema";
import { referenceLabelOf } from "@repo/contract/record/record-schema";
import { formatCount, truncate } from "@repo/contract/text";
import { formatDateForDisplay } from "@repo/datagrid/lib/data-grid-values";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import { getValueFilterCondition } from "@repo/datagrid/lib/filter-utils";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { DropdownMenuItem } from "@repo/ui/components/dropdown-menu";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

const VALUES_SHOWN = 20;
const LABEL_LENGTH = 48;

const Note = ({ children }: { children: ReactNode }) => (
  <p className="max-w-64 px-2 py-1.5 text-xs text-muted-foreground">{children}</p>
);

const keyLabel = (
  field: Field,
  filterField: FilterField,
  key: AggregateKey,
  labels: AggregateResult["referenceLabels"],
) => {
  if (key === null || key === "") {
    return "Empty";
  }

  if (key === true || key === false) {
    return key ? "Checked" : "Not checked";
  }

  const text = String(key);
  const targetObjectId = field.config.reference?.targetObjectId;

  if (targetObjectId !== undefined && targetObjectId !== "") {
    return referenceLabelOf(labels, targetObjectId, text);
  }

  if (filterField.variant === "date") {
    return formatDateForDisplay(text);
  }

  return filterField.options?.find((option) => option.value === text)?.label ?? text;
};

const countText = (value: AggregateResult["groups"][number]["values"][number] | undefined) =>
  value === null || value === undefined ? "" : formatCount(Number(value));

interface ColumnValuesProps {
  field: Field;
  filterField: FilterField;
  object: string;
  onFilterAdd: (condition: FilterCondition) => void;
  query: ViewQuery;
}

/**
 * A field's most frequent values among the records the view shows, each with its count (by day
 * for a date), from `records.aggregate`; a click filters the view by it.
 */
export const ColumnValues = ({
  field,
  filterField,
  object,
  onFilterAdd,
  query,
}: ColumnValuesProps) => {
  const workspace = useWorkspaceSlug();
  const grouping: AggregateGrouping = { field: field.id };

  if (filterField.variant === "date") {
    grouping.bucket = "day";
  }

  const read = readStateOf(
    useQuery(
      orpc.records.aggregate.queryOptions({
        input: {
          filter: query.filter,
          groupBy: [grouping],
          limit: VALUES_SHOWN,
          measures: [{ fn: "count" }],
          object,
          search: query.search,
          sort: { by: "measure", direction: "desc" },
          timeZone: query.timeZone,
          workspace,
        },
      }),
    ),
  );

  if (read.kind === "loading") {
    return <Note>Counting…</Note>;
  }

  if (read.kind !== "ready") {
    return <Note>Couldn&apos;t count its values: {read.failure.message}</Note>;
  }

  const { groups, referenceLabels, truncated } = read.data;

  if (groups.length === 0) {
    return <Note>No records</Note>;
  }

  return (
    <>
      {groups.map(({ keys: [key = null], values: [count] }) => {
        const condition = getValueFilterCondition(filterField, key, false);

        return (
          <DropdownMenuItem
            key={String(key)}
            disabled={!condition}
            onClick={() => {
              if (condition) {
                onFilterAdd(condition);
              }
            }}
          >
            <span className="min-w-0 flex-1 truncate">
              {truncate(keyLabel(field, filterField, key, referenceLabels), LABEL_LENGTH)}
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">{countText(count)}</span>
          </DropdownMenuItem>
        );
      })}
      {truncated ? <Note>The {VALUES_SHOWN} most frequent</Note> : null}
    </>
  );
};
