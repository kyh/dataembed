"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { recordValuesInput } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useReferenceLabels } from "@/components/records/records-context";
import type { OptimisticWrite } from "@/components/records/optimistic-writes";
import { applyWrite, revertWrite } from "@/components/records/optimistic-writes";
import { orpc } from "@/orpc/client";

const NO_LABELS: ReferenceLabels = {};

/**
 * One record, read and edited where it shows (its page, the peek sheet): `save` writes a field
 * optimistically and offers its undo; `confirmDelete` asks, deletes, then calls `onDeleted`.
 */
export const useRecordEditor = ({
  object,
  onDeleted,
  recordId,
}: {
  object: CrmObject;
  /** After the delete answered, the record's own reads gone: leave what showed it. */
  onDeleted: () => void;
  recordId: string;
}) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  // Set once the record is deleted: its reads stop (they'd 404) while its view goes away.
  const [deleted, setDeleted] = useState(false);
  const recordOptions = orpc.records.get.queryOptions({
    enabled: !deleted,
    input: { object: object.id, recordId, workspace },
  });
  const record = useQuery(recordOptions);
  const references = useReferenceLabels(record.data?.referenceLabels ?? NO_LABELS);

  const offerUndo = useUndo();
  const updateKey = orpc.records.update.mutationKey();
  /** Saves still running, this one included (a mutation counts until its callbacks finish). */
  const savesInFlight = () => queryClient.isMutating({ mutationKey: updateKey });
  const update = useMutation(
    orpc.records.update.mutationOptions<OptimisticWrite>({
      // Undo only this save's fields, and only where they still show its value: another save
      // may have written other fields (or this one) since, and restoring the whole snapshot
      // taken when this save started would wipe those edits.
      // A failed save reads the record again as stored (its `invalidates`).
      onError: (_error, _variables, write) => {
        if (write) {
          queryClient.setQueryData(recordOptions.queryKey, (current) =>
            current
              ? {
                  ...current,
                  record: { ...current.record, values: revertWrite(current.record.values, write) },
                }
              : current,
          );
        }
      },
      // Show the edit at once, so the next edit (another field, or the same one) builds on it.
      onMutate: async (variables) => {
        await queryClient.cancelQueries({ queryKey: recordOptions.queryKey });
        const before = queryClient.getQueryData(recordOptions.queryKey)?.record.values;
        const parsed = recordValuesInput.safeParse(variables.values);
        const written = parsed.success ? parsed.data : {};
        queryClient.setQueryData(recordOptions.queryKey, (current) =>
          current
            ? {
                ...current,
                record: { ...current.record, values: applyWrite(current.record.values, written) },
              }
            : current,
        );
        return { before, written };
      },
      // Only the last save to settle shows its answer (one settling while another runs would put
      // back the other's old value); the record is read again once the last one has answered.
      onSuccess: ({ activityIds, record: saved }) => {
        offerUndo(`${object.labelSingular} updated`, activityIds);
        if (savesInFlight() > 1) {
          return;
        }
        queryClient.setQueryData(recordOptions.queryKey, (previous) =>
          previous ? { ...previous, record: saved } : previous,
        );
      },
    }),
  );
  // The record's own reads go before the delete invalidates the rest (the lists and other
  // records' related lists that may still show it): read again on the way out, they would 404.
  // Its query is disabled from the next render.
  const remove = useMutation(
    orpc.records.delete.mutationOptions({
      onSuccess: () => {
        // The confirm dialog awaits the delete, which stays pending until its reads land: what it
        // confirmed on is gone now.
        alertDialog.close();
        setDeleted(true);
        queryClient.removeQueries({
          queryKey: orpc.records.key({ input: { object: object.id, recordId } }),
        });
        toast.success(`${object.labelSingular} deleted`);
        onDeleted();
      },
    }),
  );

  const save = (attribute: Attribute, value: JsonValue, label?: string) => {
    if (label !== undefined && attribute.config.reference) {
      references.remember(attribute.config.reference.targetObjectId, String(value), label);
    }
    update.mutate({ object: object.id, recordId, values: { [attribute.id]: value }, workspace });
  };

  const confirmDelete = () =>
    alertDialog.open(`Delete this ${object.labelSingular.toLowerCase()}?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await remove.mutateAsync({ object: object.id, recordIds: [recordId], workspace });
        },
        variant: "destructive",
      },
      description: "This can't be undone.",
    });

  return {
    confirmDelete,
    deleted,
    deleting: remove.isPending,
    record,
    referenceLabels: references.labels,
    save,
  };
};
