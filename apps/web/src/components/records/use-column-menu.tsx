"use client";

import { useCallback } from "react";
import { PencilIcon, RotateCcwIcon } from "lucide-react";
import type { Column } from "@tanstack/react-table";
import { DropdownMenuItem } from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";

import type { CrmRecord } from "@repo/contract/record/record-schema";
import type { Field } from "@repo/contract/field/field-schema";
import { columnPath } from "@repo/contract/view/view-layer";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { fieldActionsFor } from "@/components/plugins/use-plugins";

import type { ViewCustomization } from "./use-view-customization";

interface ColumnMenuOptions {
  actions: PluginActionSummary[];
  fieldsById: ReadonlyMap<string, Field>;
  /** The viewer's own parts of the view: a column of theirs can be reset to everyone's. */
  customization: Pick<ViewCustomization, "mine" | "reset">;
  object: CrmObject;
  onEditField: (field: Field) => void;
  onRunAction: (action: PluginActionSummary, field: Field) => void;
}

/**
 * Items appended to each field column's header menu: edit the field, the plugin actions that
 * apply to its type (e.g. "Run AI column"), and "Reset column" while its width, pin or visibility
 * is the viewer's own.
 */
export const useColumnMenu = ({
  actions,
  fieldsById,
  customization: { mine, reset },
  object,
  onEditField,
  onRunAction,
}: ColumnMenuOptions) =>
  useCallback(
    (column: Column<DataGridFeatures, CrmRecord>) => {
      const field = fieldsById.get(column.id);

      if (!field) {
        return null;
      }

      const path = columnPath(field.id);

      return (
        <>
          <DropdownMenuItem onClick={() => onEditField(field)}>
            <PencilIcon />
            Edit field
          </DropdownMenuItem>
          {fieldActionsFor(actions, object, field).map((action) => (
            <DropdownMenuItem
              key={`${action.pluginId}:${action.id}`}
              onClick={() => onRunAction(action, field)}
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
    [actions, fieldsById, mine, object, onEditField, onRunAction, reset],
  );
