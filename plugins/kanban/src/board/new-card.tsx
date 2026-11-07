"use client";

import { useState } from "react";
import type { KeyboardEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Input } from "@repo/ui/components/input";

import { recordValuesInput } from "@repo/contract/crm/value-schema";
import { readBackRow } from "@repo/contract/record/record-schema";

import { useHost } from "@repo/plugin-sdk/app";

import type { BoardColumn } from "./columns";
import type { ColumnPages } from "./move";
import { withCard } from "./move";
import type { BoardWriteTargets } from "./use-move-card";
import { columnWith } from "./use-move-card";

/**
 * Adding a card: a record with its title and the column's option. The created record goes on top
 * of its column; every loaded column is in `meta.updated`, so none of them is read again for it.
 */
export const useAddCard = ({ columns, groupBy, object }: BoardWriteTargets) => {
  const { orpc } = useHost();
  const queryClient = useQueryClient();
  const mutation = useMutation(
    orpc.records.create.mutationOptions({
      meta: { updated: columns.map((loaded) => loaded.key) },
      onSuccess: ({ records: [record] }, { records: [written] }) => {
        const values = written?.values ?? {};
        const target = columnWith(columns, values, groupBy.id);
        if (!record || !target) {
          return;
        }
        // Not read back: the values it wrote, until the column is read again.
        const wrote = recordValuesInput.safeParse(values);
        const row = readBackRow(record) ?? {
          cells: {},
          id: record.id,
          values: wrote.success ? wrote.data : {},
        };
        queryClient.setQueryData<ColumnPages>(target.key, (data) => withCard(data, row, null));
      },
    }),
  );
  return {
    add: async (column: BoardColumn, labelId: string, label: string) => {
      await mutation.mutateAsync({
        object: object.id,
        records: [{ values: { [groupBy.id]: column.value, [labelId]: label } }],
      });
    },
    pending: mutation.isPending,
  };
};

/** The inline input a column adds a card with: Enter adds it and keeps the input for the next. */
export const NewCard = ({
  column,
  noun,
  onAdd,
  onClose,
  pending,
}: {
  column: BoardColumn;
  /** What a card is ("deal"). */
  noun: string;
  onAdd: (label: string) => Promise<void>;
  onClose: () => void;
  pending: boolean;
}) => {
  const [label, setLabel] = useState("");
  // Cleared once added; a failed add keeps the text (its error toast says why).
  const add = async (text: string) => {
    try {
      await onAdd(text);
      setLabel("");
    } catch {
      // Shown by the mutation's toast.
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Enter" || pending) {
      return;
    }
    event.preventDefault();
    const text = label.trim();
    if (text === "") {
      onClose();
      return;
    }
    void add(text);
  };
  return (
    <Input
      autoFocus
      aria-label={`New ${noun} in ${column.label}`}
      placeholder={`New ${noun}…`}
      className="h-8 bg-background"
      value={label}
      maxLength={500}
      disabled={pending}
      onChange={(event) => setLabel(event.target.value)}
      onBlur={() => {
        if (label.trim() === "") {
          onClose();
        }
      }}
      onKeyDown={onKeyDown}
    />
  );
};
