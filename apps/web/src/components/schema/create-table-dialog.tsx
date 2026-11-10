"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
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
import { formatCount, humanize, pluralNoun } from "@repo/contract/text";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import type { CsvFile } from "@/components/records/import/csv-file-input";
import { CsvFileInput } from "@/components/records/import/csv-file-input";
import { inferColumns } from "@/components/records/import/infer-types";
import { rowsOf } from "@/components/records/import/map-columns";
import { rowsLabel } from "@/components/records/import/parse-csv";
import { useImportBatches } from "@/components/records/import/use-import-batches";
import { orpc } from "@/orpc/client";

import { SchemaPreviewPanel, useSchemaChange, useSchemaPreview } from "./schema-change";
import type { SchemaChange } from "./schema-change-state";
import { NOTHING_PREVIEWED } from "./schema-change-state";

/** Besides its key and `created_at`. */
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

const columnsOf = (csv: CsvFile | null): readonly NewColumn[] =>
  csv ? inferColumns(csv.table) : [NAME_COLUMN];

const labelOfFile = (name: string) => humanize(name.replace(/\.[^.]*$/u, ""));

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
  const schemaChange = useSchemaChange();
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
    onSubmit: async ({ meta: { preview } }) => {
      if (preview.kind !== "ready") {
        return;
      }
      const outcome = await schemaChange.apply(preview);
      switch (outcome.kind) {
        case "applied": {
          break;
        }
        case "ran": {
          toast.warning(
            outcome.message,
            csv
              ? { description: "Its rows weren't imported: import the file into it once it shows." }
              : undefined,
          );
          onDone();
          return;
        }
        case "refused": {
          return;
        }
        default: {
          return outcome satisfies never;
        }
      }
      const { attributes, object } = outcome.result;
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
    onSubmitMeta: NOTHING_PREVIEWED,
  });
  const draft = useStore(form.store, (state) => state.values);
  const source = sources.find((candidate) => candidate.id === draft.dataSource);
  const preview = useSchemaPreview(changeOf(draft, columns));

  return (
    <form
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit({ preview });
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
        <SchemaPreviewPanel preview={preview} />
      </FieldGroup>
      <DialogFooter className="items-center">
        {schemaChange.refusal === null ? null : (
          <FieldError className="mr-auto">{schemaChange.refusal}</FieldError>
        )}
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={preview.kind !== "ready"}
          loading={schemaChange.applying || batches.run.phase === "running"}
        >
          {batches.run.phase === "running"
            ? `Importing ${formatCount(batches.run.done)} of ${rowsLabel(batches.run.total)}`
            : "Create table"}
        </Button>
      </DialogFooter>
    </form>
  );
};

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

/** A source that doesn't allow schema changes says so in the preview. */
export const CreateTableDialog = ({ onOpenChange, open }: CreateTableDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      {open ? <CreateTableBody onDone={() => onOpenChange(false)} /> : null}
    </DialogContent>
  </Dialog>
);
