"use client";

import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { client, orpc } from "@/orpc/react";

/** An object's schema changed: its definition and every record read that carries its values. */
export const invalidateObjectSchema = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.objects.get.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.objects.list.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.list.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.get.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.related.key() }),
  ]);

const toastError = (error: Error) => toast.error(error.message);

/** Creating and updating attributes, with the schema caches refreshed on success. */
export const useSaveAttribute = () => {
  const queryClient = useQueryClient();
  const onSuccess = () => invalidateObjectSchema(queryClient);
  const create = useMutation(
    orpc.attributes.create.mutationOptions({ onError: toastError, onSuccess }),
  );
  const update = useMutation(
    orpc.attributes.update.mutationOptions({ onError: toastError, onSuccess }),
  );
  return { create, isPending: create.isPending || update.isPending, update };
};

/** Asks, then deletes a field. Managed columns are dropped; connected ones are only hidden. */
export const useDeleteAttribute = () => {
  const queryClient = useQueryClient();
  return useCallback(
    (attribute: Attribute, object: CrmObject) => {
      const managed = object.origin === "managed" || attribute.storage === "overlay";
      alertDialog.open(`Delete “${attribute.label}”?`, {
        action: {
          label: "Delete field",
          onClick: async () => {
            try {
              await client.attributes.delete({ id: attribute.id });
              await invalidateObjectSchema(queryClient);
              toast.success(`Deleted ${attribute.label}`);
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Couldn't delete the field.");
            }
          },
        },
        cancel: { label: "Cancel" },
        description: managed
          ? "Its values are deleted for every record. This can't be undone."
          : "The column stays in your database; dataembed stops showing it.",
      });
    },
    [queryClient],
  );
};
