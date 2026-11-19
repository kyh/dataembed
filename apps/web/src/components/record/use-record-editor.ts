"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import type { AlertHandle } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { deleteRecordsPrompt, recordsChanged } from "@repo/contract/object/object-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import type { FieldSaveResult } from "@repo/plugin-sdk/contributions/panels";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import type { WriteInFlight } from "@/components/records/optimistic-writes";
import { optimisticWrites, recordRow } from "@/components/records/optimistic-writes";
import { orpc } from "@/orpc/client";

const NO_LABELS: ReferenceLabels = {};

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
  const [deleted, setDeleted] = useState(false);

  const recordOptions = orpc.records.get.queryOptions({
    enabled: !deleted,
    input: { object: object.id, recordId, workspace },
  });

  const query = useQuery(recordOptions);

  const offerUndo = useUndo();
  const writes = optimisticWrites(queryClient, recordOptions.queryKey, recordRow);

  const update = useMutation(
    orpc.records.update.mutationOptions<WriteInFlight>({
      onError: (_error, _variables, write) => writes.refused(write),
      onMutate: ({ recordId: id, values }) => writes.start([{ recordId: id, values }]),
      onSuccess: ({ activityIds, record: saved }, _variables, write) => {
        writes.stored(write, [saved]);
        offerUndo(recordsChanged(object, 1, "updated"), activityIds);
      },
    }),
  );

  const [dialog, setDialog] = useState<AlertHandle | null>(null);

  const remove = useMutation(
    orpc.records.delete.mutationOptions({
      onSuccess: () => {
        dialog?.close();
        setDeleted(true);
        queryClient.removeQueries({
          queryKey: orpc.records.key({ input: { object: object.id, recordId } }),
        });
        toast.success(recordsChanged(object, 1, "deleted"));
        onDeleted();
      },
    }),
  );

  const save = async (attribute: Attribute, value: JsonValue) => {
    try {
      await update.mutateAsync({
        object: object.id,
        recordId,
        values: { [attribute.id]: value },
        workspace,
      });

      return { kind: "saved" } satisfies FieldSaveResult;
    } catch (error) {
      return {
        kind: "refused",
        reason: error instanceof Error ? error.message : "The save failed",
      } satisfies FieldSaveResult;
    }
  };

  const confirmDelete = () => {
    const { description, title } = deleteRecordsPrompt(object, 1);
    setDialog(
      alertDialog.open(title, {
        action: {
          label: "Delete",
          onClick: async () => {
            await remove.mutateAsync({ object: object.id, recordIds: [recordId], workspace });
          },
          variant: "destructive",
        },
        description,
      }),
    );
  };

  return {
    confirmDelete,
    deleted,
    deleting: remove.isPending,
    record: readStateOf(query),
    referenceLabels: query.data?.referenceLabels ?? NO_LABELS,
    save,
  };
};
