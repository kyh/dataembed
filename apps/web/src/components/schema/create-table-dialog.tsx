"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useStore } from "@tanstack/react-form";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { NewColumn } from "@repo/contract/schema/schema-op-schema";
import { MAX_NEW_COLUMNS, sqlNameSchema, toSqlName } from "@repo/contract/schema/schema-op-schema";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import type { CsvFile } from "@/components/records/import/csv-file-input";
import { CsvFileInput } from "@/components/records/import/csv-file-input";
import { inferColumns } from "@/components/records/import/infer-types";
import { rowsOf } from "@/components/records/import/map-columns";
import { useImportBatches } from "@/components/records/import/use-import-batches";
import { orpc } from "@/orpc/client";

import type { SchemaChange } from "./sql-preview";
import { SchemaPreviewPanel, useSchemaPreview } from "./sql-preview";

const rowsLabel = (count: number) => `${formatCount(count)} ${pluralNoun(count, "row")}`;

/** The column a new table starts with besides its key and `created_at`: the records' names. */
const NAME_COLUMN: NewColumn = { config: {}, label: "Name", name: "name", type: "text" };

interface NewTableDraft {
  dataSource: string;
  label: string;
  schema: string;
  table: string;
}

/** The schema a new table goes in by default: `public` when the source browses it. */
const defaultSchemaOf = (source: DataSource | undefined) =>
  source?.schemas.includes("public") ? "public" : (source?.schemas[0] ?? "public");

/** The columns besides `id` and `created_at`: a CSV file's, or Name. */
const columnsOf = (csv: CsvFile | null): readonly NewColumn[] =>
  csv ? inferColumns(csv.table) : [NAME_COLUMN];

/** A file's name as a table's ("open-deals.csv" → "Open deals"). */
const labelOfFile = (name: string) => {
  const words = name
    .replace(/\.[^.]*$/u, "")
    .replaceAll(/[-_\s]+/gu, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The change a draft makes, once its name and table are complete; else null. */
const changeOf = (draft: NewTableDraft, columns: readonly NewColumn[]): SchemaChange | null =>
  draft.label.trim() === "" ||
  !sqlNameSchema.safeParse(draft.table).success ||
  columns.length > MAX_NEW_COLUMNS
    ? null
    : {
        columns: [...columns],
        target: {
          dataSource: draft.dataSource,
          kind: "newTable",
          label: draft.label.trim(),
          schema: draft.schema,
          table: draft.table,
        },
      };

const CreateTableForm = ({
  onDone,
  sources,
}: {
  onDone: () => void;
  sources: readonly [DataSource, ...DataSource[]];
}) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const apply = useMutation(orpc.schema.change.mutationOptions({ meta: { errorToast: false } }));
  const [csv, setCsv] = useState<CsvFile | null>(null);
  const columns = useMemo(() => columnsOf(csv), [csv]);
  const batches = useImportBatches();
  const first = sources.find((source) => source.accessMode === "schema_write") ?? sources[0];
  const defaultValues: NewTableDraft = {
    dataSource: first.id,
    label: "",
    schema: defaultSchemaOf(first),
    table: "",
  };
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      const change = changeOf(value, columns);
      if (change === null) {
        return;
      }
      // A refusal shows under the form (`apply.error`).
      const created = await apply.mutateAsync({ ...change, workspace }).catch(() => null);
      if (created === null) {
        return;
      }
      const { attributes, object } = created;
      if (csv) {
        const rows = rowsOf(
          csv.table,
          columns.map(
            (column) =>
              attributes.find((attribute) => attribute.columnName === column.name)?.id ?? null,
          ),
          attributes,
        );
        const run = await batches.importRows(object.id, rows, { onConflict: "error" });
        if (run.phase === "failed") {
          toast.error(`${object.labelPlural} created, but its rows weren't all imported`, {
            description: run.message,
          });
        } else {
          toast.success(`${object.labelPlural} created with ${rowsLabel(rows.length)}`);
        }
      } else {
        toast.success(`${object.labelPlural} created`);
      }
      onDone();
      router.push(objectHref(workspace, object.slug));
    },
  });
  const draft = useStore(form.store, (state) => state.values);
  const source = sources.find((candidate) => candidate.id === draft.dataSource);
  const change = changeOf(draft, columns);
  const preview = useSchemaPreview(change);
  const ready =
    change !== null &&
    !preview.isError &&
    !preview.isPlaceholderData &&
    preview.data?.refusal === null;

  return (
    <form
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>New table</DialogTitle>
        <DialogDescription>
          {csv
            ? "A table in your database, with an id, a created time and a column for each of the file's columns; it becomes an object, and the file's rows its records."
            : "A table in your database, with an id, a created time and a Name column; it becomes an object. Add more fields from its grid."}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup className="gap-4">
        {csv ? (
          <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
            <span className="min-w-0 truncate">
              {csv.name} · {rowsLabel(csv.table.rows.length)}, {formatCount(columns.length)}{" "}
              {pluralNoun(columns.length, "column")}
            </span>
            <Button type="button" variant="ghost" size="sm" onClick={() => setCsv(null)}>
              Remove
            </Button>
          </div>
        ) : (
          <CsvFileInput
            label="Start from a CSV file"
            onPicked={(picked) => {
              setCsv(picked);
              if (form.getFieldValue("label").trim() === "") {
                const label = labelOfFile(picked.name);
                form.setFieldValue("label", label);
                if (form.getFieldMeta("table")?.isDirty !== true) {
                  form.setFieldValue("table", toSqlName(label), { dontUpdateMeta: true });
                }
              }
            }}
          />
        )}
        {columns.length > MAX_NEW_COLUMNS ? (
          <FieldError>
            The file has {formatCount(columns.length)} columns: a new table takes at most{" "}
            {formatCount(MAX_NEW_COLUMNS)}.
          </FieldError>
        ) : null}
        <form.AppField
          name="label"
          listeners={{
            onChange: ({ value }) => {
              if (form.getFieldMeta("table")?.isDirty !== true) {
                form.setFieldValue("table", toSqlName(value), { dontUpdateMeta: true });
              }
            },
          }}
        >
          {(field) => (
            <field.TextField
              label="Name (plural)"
              autoFocus
              maxLength={80}
              placeholder="Projects"
            />
          )}
        </form.AppField>
        <form.AppField name="table" validators={{ onChange: sqlNameSchema }}>
          {(field) => (
            <field.TextField
              label="Table"
              maxLength={63}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              className="[&_input]:font-mono"
            />
          )}
        </form.AppField>
        {sources.length > 1 ? (
          <form.AppField
            name="dataSource"
            listeners={{
              onChange: ({ value }) =>
                form.setFieldValue(
                  "schema",
                  defaultSchemaOf(sources.find((candidate) => candidate.id === value)),
                ),
            }}
          >
            {(field) => (
              <field.SelectField
                label="Data source"
                options={sources.map((candidate) => ({
                  label: candidate.name,
                  value: candidate.id,
                }))}
              />
            )}
          </form.AppField>
        ) : null}
        {source && source.schemas.length > 1 ? (
          <form.AppField name="schema">
            {(field) => (
              <field.SelectField
                label="Schema"
                options={source.schemas.map((schema) => ({ label: schema, value: schema }))}
              />
            )}
          </form.AppField>
        ) : null}
        {change === null ? null : <SchemaPreviewPanel preview={preview} />}
      </FieldGroup>
      <DialogFooter className="items-center">
        {apply.error ? <FieldError className="mr-auto">{apply.error.message}</FieldError> : null}
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!ready}
          loading={apply.isPending || batches.run.phase === "running"}
        >
          {batches.run.phase === "running"
            ? `Importing ${formatCount(batches.run.done)} of ${rowsLabel(batches.run.total)}`
            : "Create table"}
        </Button>
      </DialogFooter>
    </form>
  );
};

/** The form once the data sources are read; until then a placeholder, or a word without any. */
const CreateTableBody = ({ onDone }: { onDone: () => void }) => {
  const workspace = useWorkspaceSlug();
  const sources = useQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const [first, ...rest] = sources.data?.dataSources ?? [];
  if (first) {
    return <CreateTableForm sources={[first, ...rest]} onDone={onDone} />;
  }
  if (sources.isPending) {
    return <Skeleton className="h-48 w-full" />;
  }
  return (
    <p className="text-sm text-muted-foreground">
      Connect a database first: a new table goes in one of its schemas.
    </p>
  );
};

interface CreateTableDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * Creates a table in one of the workspace's data sources (`schema.change`), previewed before it
 * runs, then opens its records. Started from a CSV file, its columns are the file's (types
 * inferred from their values) and the file's rows are imported into it. A source that doesn't
 * allow schema changes says so in the preview.
 */
export const CreateTableDialog = ({ onOpenChange, open }: CreateTableDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      {open ? <CreateTableBody onDone={() => onOpenChange(false)} /> : null}
    </DialogContent>
  </Dialog>
);
