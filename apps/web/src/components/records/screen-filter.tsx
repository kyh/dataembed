"use client";

import { screenFilterOf } from "@repo/contract/agent/screen-show";
import type { Field } from "@repo/contract/field/field-schema";
import type { FilterGroup } from "@repo/contract/filter/filter-schema";
import { isSqlCondition } from "@repo/contract/filter/sql-condition";
import { SCREEN_FILTER_PARAM } from "@repo/contract/workspace/workspace-paths";
import { useIsVisitor } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { SparklesIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";

const withFieldIds = (filter: FilterGroup, fields: readonly Field[]) => ({
  ...filter,
  conditions: filter.conditions.map((condition) => {
    if (isSqlCondition(condition)) {
      return condition;
    }

    const field = fields.find(({ id, slug }) => id === condition.field || slug === condition.field);

    return field === undefined ? condition : { ...condition, field: field.id };
  }),
});

const dropParam = () => {
  const url = new URL(window.location.href);
  url.searchParams.delete(SCREEN_FILTER_PARAM);
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
};

/**
 * The filter the copilot's screen_show put in the URL (`?filter=`), its fields by id: the view
 * shows it in place of its own, unsaved, until the person keeps it (a view change like any other)
 * or clears it. A visitor to the public demo has nowhere to keep it.
 */
export const useScreenFilter = (fields: readonly Field[]) => {
  const param = useSearchParams().get(SCREEN_FILTER_PARAM);

  const filter = useMemo(() => {
    const parsed = screenFilterOf(param);

    return parsed === null ? null : withFieldIds(parsed, fields);
  }, [fields, param]);

  return { clear: dropParam, filter };
};

export const ScreenFilterBar = ({
  onClear,
  onKeep,
}: {
  onClear: () => void;
  onKeep: () => void;
}) => {
  const visitor = useIsVisitor();

  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-4 py-1.5 text-sm">
      <SparklesIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        The copilot is showing this view filtered.{visitor ? null : " It isn’t saved."}
      </span>
      <Button size="sm" variant="ghost" onClick={onClear}>
        Clear
      </Button>
      {visitor ? null : (
        <Button size="sm" variant="secondary" onClick={onKeep}>
          Keep it
        </Button>
      )}
    </div>
  );
};
