"use client";

import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { Field } from "@repo/contract/field/field-schema";
import type { FilterCondition } from "@repo/contract/filter/filter-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { isGroupable } from "@repo/contract/record/aggregate-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";
import { columnPath } from "@repo/contract/view/view-layer";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import { useMayCall } from "@repo/plugin-sdk/app";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";
import type { Column } from "@tanstack/react-table";
import { ListIcon, PencilIcon, RotateCcwIcon } from "lucide-react";
import { useCallback } from "react";

import { fieldActionsFor } from "#/plugin-host/use-plugins.ts";

import { ColumnValues } from "./column-values.tsx";
import type { ViewCustomization } from "./use-view-customization.ts";

interface ColumnMenuOptions {
  actions: PluginActionSummary[];
  fieldsById: ReadonlyMap<string, Field>;
  /** The viewer's own parts of the view: a column of theirs can be reset to everyone's. */
  customization: Pick<ViewCustomization, "mine" | "reset">;
  filterFields: readonly FilterField[];
  object: DataObject;
  onEditField: (field: Field) => void;
  onFilterAdd: (condition: FilterCondition) => void;
  onRunAction: (action: PluginActionSummary, field: Field) => void;
  /** What the view shows: Values counts among those records. */
  query: ViewQuery;
}

/**
 * Items appended to each field column's header menu: edit the field (for whoever may), its Values (the most
 * frequent, counted, a click filtering by one) when records group by it, the plugin actions that
 * apply to its type (e.g. "Run AI column"), and "Reset column" while its width, pin or visibility
 * is the viewer's own.
 */
export const useColumnMenu = ({
  actions,
  fieldsById,
  customization: { mine, reset },
  filterFields,
  object,
  onEditField,
  onFilterAdd,
  onRunAction,
  query,
}: ColumnMenuOptions) => {
  const mayEdit = useMayCall(["fields", "update"]);

  return useCallback(
    (column: Column<DataGridFeatures, DataRecord>) => {
      const field = fieldsById.get(column.id);

      if (!field) {
        return null;
      }

      const path = columnPath(field.id);

      const filterField = filterFields.find(
        (candidate) => candidate.id === field.id && candidate.related === undefined,
      );

      return (
        <>
          {mayEdit ? (
            <DropdownMenuItem
              onClick={() => {
                onEditField(field);
              }}
            >
              <PencilIcon />
              Edit field
            </DropdownMenuItem>
          ) : null}
          {filterField && isGroupable(field) ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ListIcon />
                Values
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-80 min-w-48 overflow-y-auto">
                <ColumnValues
                  field={field}
                  filterField={filterField}
                  object={object.id}
                  onFilterAdd={onFilterAdd}
                  query={query}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {fieldActionsFor(actions, object, field).map((action) => (
            <DropdownMenuItem
              key={`${action.pluginId}:${action.id}`}
              onClick={() => {
                onRunAction(action, field);
              }}
            >
              <Icon name={action.icon} />
              {action.title}
            </DropdownMenuItem>
          ))}
          {mine.includes(path) ? (
            <DropdownMenuItem
              onClick={() => {
                reset([path]);
              }}
            >
              <RotateCcwIcon />
              Reset column
            </DropdownMenuItem>
          ) : null}
        </>
      );
    },
    [
      actions,
      fieldsById,
      filterFields,
      mayEdit,
      mine,
      object,
      onEditField,
      onFilterAdd,
      onRunAction,
      query,
      reset,
    ],
  );
};
