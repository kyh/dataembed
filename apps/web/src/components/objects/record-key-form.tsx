"use client";

import { useId } from "react";
import { KeyRoundIcon } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { FieldError } from "@repo/ui/components/field";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

const keyColumnsOf = (attributes: Attribute[]) =>
  attributes.filter(hasLiveColumn).toSorted((a, b) => a.position - b.position);

/**
 * Designates the record key of a table or view that has none, once, after a confirmation. Until it
 * has one its records can't be opened or edited; the server checks the chosen columns against the
 * live data (unique together, never empty) and says which check failed.
 */
export const RecordKeyForm = ({
  attributes,
  object,
}: {
  attributes: Attribute[];
  object: CrmObject;
}) => {
  const workspace = useWorkspaceSlug();
  const id = useId();
  const designate = useMutation(
    orpc.objects.setKey.mutationOptions({
      meta: { errorToast: false },
      onSuccess: () => {
        toast.success("Record key saved");
      },
    }),
  );
  const columns = keyColumnsOf(attributes);
  const labelOf = (columnName: string) =>
    columns.find((attribute) => attribute.columnName === columnName)?.label ?? columnName;
  // Column names, in the order they were picked (a composite key's order).
  const noKey: string[] = [];
  const form = useAppForm({
    defaultValues: { primaryKey: noKey },
    onSubmit: ({ value: { primaryKey } }) => {
      alertDialog.open("Save this record key?", {
        action: {
          label: "Save key",
          onClick: async () => {
            await designate.mutateAsync({ object: object.id, primaryKey, workspace });
          },
        },
        description: `${primaryKey.map(labelOf).join(", ")} will identify each ${object.labelSingular.toLowerCase()}. A key can't be changed once it's saved.`,
      });
    },
  });

  return (
    <form
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-lg border border-amber-500/40 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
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
          empty; dataembed checks the current data before saving. A key can&apos;t be changed once
          saved.
        </p>
      </div>
      <form.Field name="primaryKey">
        {(field) => {
          const picked = field.state.value;
          const toggle = (columnName: string, checked: boolean) => {
            designate.reset();
            const others = picked.filter((name) => name !== columnName);
            field.handleChange(checked ? [...others, columnName] : others);
          };
          return (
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
          );
        }}
      </form.Field>
      {designate.error ? <FieldError>{designate.error.message}</FieldError> : null}
      <div className="flex justify-end">
        <form.Subscribe selector={(state) => state.values.primaryKey.length > 0}>
          {(picked) => (
            <Button type="submit" size="sm" disabled={!picked} loading={designate.isPending}>
              Save key
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
};
