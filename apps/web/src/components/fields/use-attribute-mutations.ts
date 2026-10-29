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

/**
 * Creating and updating attributes. Errors stay on the mutations (`error`) for the form to show
 * next to its button.
 */
export const useSaveAttribute = () => {
  const meta = { errorToast: false } as const;
  const create = useMutation(orpc.attributes.create.mutationOptions({ meta }));
  const update = useMutation(orpc.attributes.update.mutationOptions({ meta }));
  return {
    create,
    error: create.error ?? update.error,
    isPending: create.isPending || update.isPending,
    reset: () => {
      create.reset();
      update.reset();
    },
    update,
  };
};

/**
 * Asks, then deletes a field. Managed columns are dropped; connected ones are only hidden. An
 * open grid stops showing, filtering and sorting by it once the schema refetches: its record
 * lists are only marked stale until then (they may still name the field).
 */
export const useDeleteAttribute = () => {
  const { mutateAsync: remove } = useMutation(orpc.attributes.delete.mutationOptions());
  return useCallback(
    (attribute: Attribute, object: CrmObject) => {
      const managed = object.origin === "managed" || attribute.storage === "overlay";
      alertDialog.open(`Delete “${attribute.label}”?`, {
        action: {
          label: "Delete field",
          onClick: async () => {
            await remove({ attribute: attribute.id, object: object.id });
            toast.success(`Deleted ${attribute.label}`);
          },
          variant: "destructive",
        },
        description: managed
          ? "Its values are deleted for every record. This can't be undone."
          : "The column stays in your database; dataembed stops showing it.",
      });
    },
    [remove],
  );
};
