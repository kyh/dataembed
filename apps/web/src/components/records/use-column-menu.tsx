"use client";

import { useCallback } from "react";
import { PencilIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import type { Column } from "@tanstack/react-table";
import { DropdownMenuItem } from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { columnPath } from "@repo/contract/crm/view-layer";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { useDeleteAttribute } from "@/components/fields/use-attribute-mutations";
import { attributeActionsFor } from "@/components/plugins/use-plugins";

import type { ViewCustomization } from "./use-view-customization";

interface ColumnMenuOptions {
  actions: PluginActionInfo[];
  attributesById: ReadonlyMap<string, Attribute>;
  /** The viewer's own parts of the view: a column of theirs can be reset to everyone's. */
  customization: ViewCustomization;
  object: CrmObject;
  onEditField: (attribute: Attribute) => void;
  onRunAction: (action: PluginActionInfo, attribute: Attribute) => void;
}

/**
 * Items appended to each attribute column's header menu: edit the field, the plugin actions that
 * apply to its type (e.g. "Run AI column"), "Reset column" while its width, pin or visibility is
 * the viewer's own, and, for admins, delete a field whose column is gone.
 */
export const useColumnMenu = ({
  actions,
  attributesById,
  customization: { mine, reset },
  object,
  onEditField,
  onRunAction,
}: ColumnMenuOptions) => {
  const deleteFor = useDeleteAttribute();
  return useCallback(
    (column: Column<DataGridFeatures, RecordRow>) => {
      const attribute = attributesById.get(column.id);
      if (!attribute) {
        return null;
      }
      const remove = deleteFor(attribute);
      const path = columnPath(attribute.id);
      return (
        <>
          <DropdownMenuItem onClick={() => onEditField(attribute)}>
            <PencilIcon />
            Edit field
          </DropdownMenuItem>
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
          {remove ? (
            <DropdownMenuItem variant="destructive" onClick={remove}>
              <Trash2Icon />
              Delete field
            </DropdownMenuItem>
          ) : null}
        </>
      );
    },
    [actions, attributesById, deleteFor, mine, object, onEditField, onRunAction, reset],
  );
};
