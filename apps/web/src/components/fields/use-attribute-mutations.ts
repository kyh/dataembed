"use client";

import { useCallback } from "react";
import { matchQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { showError } from "@/lib/show-error";
import { client, orpc } from "@/orpc/react";

/**
 * An object's schema changed: its definition and every record read that carries its values.
 * `except` names one `objects.get` query to leave alone: a deleted object's own, which would only
 * answer NOT_FOUND now (see the object settings' delete).
 */
export const invalidateObjectSchema = (
  queryClient: QueryClient,
  { except }: { except?: QueryKey } = {},
) =>
  Promise.all([
    queryClient.invalidateQueries({
      predicate: (query) =>
        except === undefined || !matchQuery({ exact: true, queryKey: except }, query),
      queryKey: orpc.objects.get.key(),
    }),
    queryClient.invalidateQueries({ queryKey: orpc.objects.list.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.list.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.get.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.related.key() }),
  ]);

/**
 * Creating and updating attributes, with the schema caches refreshed on success. Errors stay on
 * the mutations (`error`) for the form to show next to its button.
 */
export const useSaveAttribute = () => {
  const queryClient = useQueryClient();
  const onSuccess = () => invalidateObjectSchema(queryClient);
  const create = useMutation(orpc.attributes.create.mutationOptions({ onSuccess }));
  const update = useMutation(orpc.attributes.update.mutationOptions({ onSuccess }));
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
 * After a field is deleted. Record lists are only marked stale: the open grid's list may still
 * filter or sort by the field until its view drops it, and refetching that list now would be
 * rejected; the grid fetches its pruned list on its own.
 */
const refreshAfterFieldDelete = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.objects.get.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.objects.list.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.list.key(), refetchType: "none" }),
    queryClient.invalidateQueries({ queryKey: orpc.records.get.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.related.key() }),
  ]);

/**
 * Asks, then deletes a field. Managed columns are dropped; connected ones are only hidden.
 * `onDeleted` lets an open view forget the field (its column, filters and sorts) at once.
 */
export const useDeleteAttribute = (onDeleted?: (attributeId: string) => void) => {
  const queryClient = useQueryClient();
  return useCallback(
    (attribute: Attribute, object: CrmObject) => {
      const managed = object.origin === "managed" || attribute.storage === "overlay";
      alertDialog.open(`Delete “${attribute.label}”?`, {
        action: {
          label: "Delete field",
          onClick: async () => {
            try {
              await client.attributes.delete({ attribute: attribute.id, object: object.id });
            } catch (error) {
              showError(error instanceof Error ? error : "Couldn't delete the field.");
              return;
            }
            onDeleted?.(attribute.id);
            toast.success(`Deleted ${attribute.label}`);
            // Not awaited: the dialog closes as soon as the field is gone.
            void refreshAfterFieldDelete(queryClient);
          },
        },
        cancel: { label: "Cancel" },
        description: managed
          ? "Its values are deleted for every record. This can't be undone."
          : "The column stays in your database; dataembed stops showing it.",
      });
    },
    [onDeleted, queryClient],
  );
};
