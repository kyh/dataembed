"use client";

import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

export const useSaveAttribute = () =>
  useMutation(orpc.attributes.update.mutationOptions({ meta: { errorToast: false } }));

/**
 * dataembed forgets the field; its column stays in the database. Record lists aren't read again
 * before the schema refetches: they may still name the field.
 */
export const useDeleteAttribute = () => {
  const workspace = useWorkspaceSlug();
  const { mutateAsync: remove } = useMutation(orpc.attributes.delete.mutationOptions());
  return useCallback(
    (attribute: Attribute, object: CrmObject) => {
      alertDialog.open(`Delete “${attribute.label}”?`, {
        action: {
          label: "Delete field",
          onClick: async () => {
            await remove({ attribute: attribute.id, object: object.id, workspace });
            toast.success(`Deleted ${attribute.label}`);
          },
          variant: "destructive",
        },
        description: "The column stays in your database; dataembed stops showing it.",
      });
    },
    [remove, workspace],
  );
};
