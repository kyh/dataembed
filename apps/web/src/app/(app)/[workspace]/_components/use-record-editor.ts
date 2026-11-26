"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { deleteRecordsPrompt, recordsChanged } from "@repo/contract/object/object-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type { FieldSaveResult } from "@repo/plugin-sdk/contributions/panels";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import type { AlertHandle } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import {
  inOneRecord,
  storeRecords,
  usePendingValues,
  withPendingValues,
} from "@/components/records/optimistic-writes";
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

  const { queryKey } = recordOptions;
  const query = useQuery(recordOptions);
  const pending = usePendingValues({ object: object.id, workspace });

  const shown = useMemo(
    () => query.data && { ...query.data, record: withPendingValues(query.data.record, pending) },
    [pending, query.data],
  );

  const offerUndo = useUndo();

  const update = useMutation(
    orpc.records.update.mutationOptions({
      onMutate: async () => {
        await queryClient.cancelQueries({ queryKey });
      },
      onSuccess: ({ activityIds, records }) => {
        storeRecords(queryClient, queryKey, inOneRecord, records);
        offerUndo(recordsChanged(object, records.length, "updated"), activityIds);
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

  const save = async (field: Field, value: JsonValue) => {
    try {
      await update.mutateAsync({
        object: object.id,
        records: [{ recordId, values: { [field.id]: value } }],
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
    record: readStateOf({
      data: shown,
      error: query.error,
      refetch: () => {
        void query.refetch();
      },
    }),
    referenceLabels: shown?.referenceLabels ?? NO_LABELS,
    save,
  };
};
