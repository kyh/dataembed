"use client";

import { useMutation } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";

import type { Field } from "@repo/contract/field/field-schema";
import { fieldDeleteProblem } from "@repo/contract/field/field-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/**
 * Only a field whose column is gone is offered: a sync would add any other back. Record lists
 * aren't read again before the schema refetches: they may still name the field.
 */
export const useDeleteField = (field: Field) => {
  const workspace = useWorkspaceSlug();
  const mayDelete = useMayCall(["fields", "delete"]);
  const { mutateAsync: remove } = useMutation(orpc.fields.delete.mutationOptions());

  if (!mayDelete || fieldDeleteProblem(field) !== null) {
    return null;
  }

  return () =>
    alertDialog.open(`Delete “${field.label}”?`, {
      action: {
        label: "Delete field",
        onClick: async () => {
          await remove({ field: field.id, object: field.objectId, workspace });
          toast.success(`Deleted ${field.label}`);
        },
        variant: "destructive",
      },
      description:
        "Its column is gone from the table: dataembed forgets the field and its settings. If the column comes back, it returns as a new field.",
    });
};
