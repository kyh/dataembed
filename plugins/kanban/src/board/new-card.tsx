"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { isRequiredOnCreate } from "@repo/contract/field/field-schema";
import { useHost } from "@repo/plugin-sdk/app";
import { Input } from "@repo/ui/components/input";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { KeyboardEvent } from "react";

import type { BoardColumn } from "./columns.ts";
import type { ColumnPages } from "./move.ts";
import { withCard } from "./move.ts";
import type { BoardWriteTargets } from "./use-move-card.ts";
import { columnWith } from "./use-move-card.ts";

/** The fields a new record can't be added without, beyond the two a card gives: its group and title. */
export const fieldsCardCantGive = (
  fields: readonly Field[],
  groupById: string,
  labelId: string | null,
) =>
  fields.filter(
    (field) =>
      field.id !== groupById && field.id !== labelId && isRequiredOnCreate(field, field.writable),
  );

export const useAddCard = ({ columns, groupBy, object }: BoardWriteTargets) => {
  const { orpc, slug } = useHost();
  const queryClient = useQueryClient();

  const mutation = useMutation(
    orpc.records.create.mutationOptions({
      meta: { updated: columns.map((loaded) => loaded.key) },
      onSuccess: ({ records: [record] }, { records: [written] }) => {
        const target = columnWith(columns, written?.values ?? {}, groupBy.id);

        if (!record || !target) {
          return;
        }

        queryClient.setQueryData<ColumnPages>(target.key, (data) => withCard(data, record, null));
      },
    }),
  );

  return {
    add: async (column: BoardColumn, labelId: string, label: string) => {
      await mutation.mutateAsync({
        object: object.id,
        records: [{ values: { [groupBy.id]: column.value, [labelId]: label } }],
        workspace: slug,
      });
    },
    pending: mutation.isPending,
  };
};

export const NewCard = ({
  column,
  noun,
  onAdd,
  onClose,
  pending,
}: {
  column: BoardColumn;
  noun: string;
  onAdd: (label: string) => Promise<void>;
  onClose: () => void;
  pending: boolean;
}) => {
  const [label, setLabel] = useState("");

  const add = async (text: string) => {
    const added = await onAdd(text)
      .then(() => true)
      .catch(() => false);

    if (added) {
      setLabel("");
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
      onChange={(event) => {
        setLabel(event.target.value);
      }}
      onBlur={() => {
        if (label.trim() === "") {
          onClose();
        }
      }}
      onKeyDown={onKeyDown}
    />
  );
};
