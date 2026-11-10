"use client";

import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { attributeDeleteProblem } from "@repo/contract/crm/attribute-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

export const useSaveAttribute = () =>
  useMutation(orpc.attributes.update.mutationOptions({ meta: { errorToast: false } }));

/**
 * Only a field whose column is gone is offered: a sync would add any other back. Record lists
 * aren't read again before the schema refetches: they may still name the field.
 */
export const useDeleteAttribute = () => {
  const workspace = useWorkspaceSlug();
  const mayDelete = useMayCall(["attributes", "delete"]);
  const { mutateAsync: remove } = useMutation(orpc.attributes.delete.mutationOptions());
  return useCallback(
    (attribute: Attribute) =>
      mayDelete && attributeDeleteProblem(attribute) === null
        ? () => {
            alertDialog.open(`Delete “${attribute.label}”?`, {
              action: {
                label: "Delete field",
                onClick: async () => {
                  await remove({ attribute: attribute.id, object: attribute.objectId, workspace });
                  toast.success(`Deleted ${attribute.label}`);
                },
                variant: "destructive",
              },
              description:
                "Its column is gone from the table: dataembed forgets the field and its settings. If the column comes back, it returns as a new field.",
            });
          }
        : null,
    [mayDelete, remove, workspace],
  );
};
