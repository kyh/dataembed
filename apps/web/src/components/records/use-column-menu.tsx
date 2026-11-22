"use client";

import { useCallback } from "react";
import { ListIcon, PencilIcon, RotateCcwIcon } from "lucide-react";
import type { Column } from "@tanstack/react-table";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { FilterCondition } from "@repo/contract/crm/filter-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { isGroupable } from "@repo/contract/record/aggregate-schema";
import { columnPath } from "@repo/contract/view/view-layer";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";
import { attributeActionsFor } from "@/components/plugins/use-plugins";

import { ColumnValues } from "./column-values";
import type { ViewCustomization } from "./use-view-customization";

interface ColumnMenuOptions {
  actions: PluginActionInfo[];
  attributesById: ReadonlyMap<string, Attribute>;
  /** The viewer's own parts of the view: a column of theirs can be reset to everyone's. */
  customization: Pick<ViewCustomization, "mine" | "reset">;
  filterFields: readonly FilterField[];
  object: CrmObject;
  onEditField: (attribute: Attribute) => void;
  onFilterAdd: (condition: FilterCondition) => void;
  onRunAction: (action: PluginActionInfo, attribute: Attribute) => void;
  /** What the view shows: Values counts among those records. */
  query: ViewQuery;
}

/**
 * Items appended to each field column's header menu: edit the field, its Values (the most
 * frequent, counted, a click filtering by one) when records group by it, the plugin actions that
 * apply to its type (e.g. "Run AI column"), and "Reset column" while its width, pin or visibility
 * is the viewer's own.
 */
export const useColumnMenu = ({
  actions,
  attributesById,
  customization: { mine, reset },
  filterFields,
  object,
  onEditField,
  onFilterAdd,
  onRunAction,
  query,
}: ColumnMenuOptions) =>
  useCallback(
    (column: Column<DataGridFeatures, RecordRow>) => {
      const attribute = attributesById.get(column.id);

      if (!attribute) {
        return null;
      }

      const path = columnPath(attribute.id);

      const field = filterFields.find(
        (candidate) => candidate.id === attribute.id && candidate.related === undefined,
      );

      return (
        <>
          <DropdownMenuItem onClick={() => onEditField(attribute)}>
            <PencilIcon />
            Edit field
          </DropdownMenuItem>
          {field && isGroupable(attribute) ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ListIcon />
                Values
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-80 min-w-48 overflow-y-auto">
                <ColumnValues
                  attribute={attribute}
                  field={field}
                  object={object.id}
                  onFilterAdd={onFilterAdd}
                  query={query}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {attributeActionsFor(actions, object, attribute).map((action) => (
            <DropdownMenuItem
              key={`${action.pluginId}:${action.id}`}
              onClick={() => onRunAction(action, attribute)}
            >
              <Icon name={action.icon} />
              {action.title}
            </DropdownMenuItem>
          ))}
          {mine.includes(path) ? (
            <DropdownMenuItem onClick={() => reset([path])}>
              <RotateCcwIcon />
              Reset column
            </DropdownMenuItem>
          ) : null}
        </>
      );
    },
    [
      actions,
      attributesById,
      filterFields,
      mine,
      object,
      onEditField,
      onFilterAdd,
      onRunAction,
      query,
      reset,
    ],
  );
