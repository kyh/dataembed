"use client";

import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { orpc } from "@/orpc/client";

/*
 * A field's change reaches every read of its object's schema, and every record read that carries
 * its values: the writes' effects refresh them (`mutation-effects.ts`).
 */

/** Updating an attribute. Its error stays on the mutation for the form to show by its button. */
export const useSaveAttribute = () =>
  useMutation(orpc.attributes.update.mutationOptions({ meta: { errorToast: false } }));

/**
 * Asks, then deletes a field: dataembed forgets it, and its column stays in the database. An open
 * grid stops showing, filtering and sorting by it once the schema refetches: its record lists are
 * only marked stale until then (they may still name the field).
 */
export const useDeleteAttribute = () => {
  const { mutateAsync: remove } = useMutation(orpc.attributes.delete.mutationOptions());
  return useCallback(
    (attribute: Attribute, object: CrmObject) => {
      alertDialog.open(`Delete “${attribute.label}”?`, {
        action: {
          label: "Delete field",
          onClick: async () => {
            await remove({ attribute: attribute.id, object: object.id });
            toast.success(`Deleted ${attribute.label}`);
          },
          variant: "destructive",
        },
        description: "The column stays in your database; dataembed stops showing it.",
      });
    },
    [remove],
  );
};
