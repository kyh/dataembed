"use client";

import { useCallback } from "react";
import { PencilIcon, Trash2Icon } from "lucide-react";
import type { Column } from "@tanstack/react-table";
import { DropdownMenuItem } from "@repo/ui/components/dropdown-menu";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { AppIcon } from "@/components/app/app-icon";
import { useDeleteAttribute } from "@/components/fields/use-attribute-mutations";
import { attributeActionsFor } from "@/components/plugins/use-plugins";
import { useIsWorkspaceAdmin } from "@/hooks/use-is-workspace-admin";

interface ColumnMenuOptions {
  actions: PluginActionInfo[];
  attributesById: ReadonlyMap<string, Attribute>;
  object: CrmObject;
  onEditField: (attribute: Attribute) => void;
  /** A field was deleted from its column menu. */
  onFieldDeleted: (attributeId: string) => void;
  onRunAction: (action: PluginActionInfo, attribute: Attribute) => void;
}

/**
 * Items appended to each attribute column's header menu: edit the field, the plugin actions that
 * apply to its type (e.g. "Run AI column"), and, for workspace admins, delete it.
 */
export const useColumnMenu = ({
  actions,
  attributesById,
  object,
  onEditField,
  onFieldDeleted,
  onRunAction,
}: ColumnMenuOptions) => {
  const deleteAttribute = useDeleteAttribute(onFieldDeleted);
  // Deleting a field is admin-only; members may still add and edit fields.
  const admin = useIsWorkspaceAdmin();
  return useCallback(
    (column: Column<DataGridFeatures, RecordRow>) => {
      const attribute = attributesById.get(column.id);
      if (!attribute) {
        return null;
      }
      const deletable = admin && !attribute.isSystem && !attribute.isPrimaryKey;
      return (
        <>
          <DropdownMenuItem onClick={() => onEditField(attribute)}>
            <PencilIcon />
            Edit field
          </DropdownMenuItem>
          {attributeActionsFor(actions, attribute).map((action) => (
            <DropdownMenuItem
              key={`${action.pluginId}:${action.id}`}
              onClick={() => onRunAction(action, attribute)}
            >
              <AppIcon name={action.icon} />
              {action.title}
            </DropdownMenuItem>
          ))}
          {deletable ? (
            <DropdownMenuItem
              variant="destructive"
              onClick={() => deleteAttribute(attribute, object)}
            >
              <Trash2Icon />
              Delete field
            </DropdownMenuItem>
          ) : null}
        </>
      );
    },
    [actions, admin, attributesById, deleteAttribute, object, onEditField, onRunAction],
  );
};
