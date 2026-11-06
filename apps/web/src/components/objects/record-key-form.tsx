"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { KeyRoundIcon } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { FieldError } from "@repo/ui/components/field";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { orpc } from "@/orpc/client";
import { readsRefreshed } from "@/orpc/mutation-effects";

/** The columns a key can be made of: real columns of the connected table, not dataembed fields. */
const keyColumnsOf = (attributes: Attribute[]) =>
  attributes
    .filter((attribute) => attribute.storage === "column" && attribute.columnName !== null)
    .toSorted((a, b) => a.position - b.position);

/**
 * Designates the record key of an imported table or view that has none. Until it has one its
 * records can't be opened, edited or given field values; the server checks the chosen columns
 * against the live data (unique together, never empty) and says which check failed.
 */
export const RecordKeyForm = ({
  attributes,
  object,
}: {
  attributes: Attribute[];
  object: CrmObject;
}) => {
  const id = useId();
  // Column names, in the order they were picked (a composite key's order).
  const [picked, setPicked] = useState<string[]>([]);
  // Its records can be opened now: its effects read every read of them again. The form shows a
  // failure (which check the data failed) next to its button, and stays busy until the page reads
  // the key, which takes the form away.
  const designate = useMutation(
    orpc.objects.update.mutationOptions({
      meta: { errorToast: false },
      onSettled: (_answer, error, _input, _onMutateResult, { client }) =>
        error === null ? readsRefreshed(client, [orpc.objects.get.key()]) : undefined,
      onSuccess: () => {
        toast.success("Record key saved");
      },
    }),
  );
  const columns = keyColumnsOf(attributes);

  const toggle = (columnName: string, checked: boolean) => {
    designate.reset();
    setPicked((previous) =>
      checked
        ? [...previous.filter((name) => name !== columnName), columnName]
        : previous.filter((name) => name !== columnName),
    );
  };
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    designate.mutate({ object: object.id, primaryKey: picked });
  };

  return (
    <form
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-lg border border-amber-500/40 p-4"
      onSubmit={handleSubmit}
    >
      <div>
        <h3 id={`${id}-title`} className="flex items-center gap-2 text-sm font-semibold">
          <KeyRoundIcon className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
          Record key
        </h3>
        <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
          This {object.sourceTable ? `table (${object.sourceTable})` : "table"} has no primary key,
          so its records can&apos;t be opened, edited or given field values yet. Pick the column, or
          columns together, that identify each row. They must be unique for every row and never
          empty; dataembed checks the current data before saving.
        </p>
      </div>
      <ul className="flex flex-col gap-1.5" aria-label="Key columns">
        {columns.map((attribute) => {
          const columnName = attribute.columnName ?? "";
          const position = picked.indexOf(columnName);
          const checkboxId = `${id}-${attribute.id}`;
          return (
            <li key={attribute.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                id={checkboxId}
                checked={position !== -1}
                onCheckedChange={(checked) => toggle(columnName, checked)}
              />
              <label htmlFor={checkboxId} className="flex min-w-0 items-center gap-2">
                <span className="font-medium">{attribute.label}</span>
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {columnName}
                  {attribute.sourceType ? ` · ${attribute.sourceType}` : ""}
                </span>
                {position !== -1 && picked.length > 1 ? (
                  <span className="text-xs text-muted-foreground">#{position + 1}</span>
                ) : null}
              </label>
            </li>
          );
        })}
      </ul>
      {designate.error ? <FieldError>{designate.error.message}</FieldError> : null}
      <div className="flex justify-end">
        <Button
          type="submit"
          size="sm"
          disabled={picked.length === 0}
          loading={designate.isPending}
        >
          Save key
        </Button>
      </div>
    </form>
  );
};
