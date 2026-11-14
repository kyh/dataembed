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
import { ACCESS_MODE_LABELS, canChangeSchema } from "@repo/contract/data-source/data-source-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { NewColumn } from "@repo/contract/schema/schema-op-schema";
import { MAX_NEW_COLUMNS, sqlNameSchema, toSqlName } from "@repo/contract/schema/schema-op-schema";
import { formatCount, humanize, pluralize } from "@repo/contract/text";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import type { CsvFile } from "@/components/records/import/csv-file-input";
import { CsvFileInput } from "@/components/records/import/csv-file-input";
import { inferColumns } from "@/components/records/import/infer-types";
import { rowsOf } from "@/components/records/import/map-columns";
import type { SettledImportRun } from "@/components/records/import/import-run";
import { lineOf, lineSpanText } from "@/components/records/import/import-run";
import { useImportRun } from "@/components/records/import/use-import-run";
import { orpc } from "@/orpc/client";

import { SchemaPreviewPanel, useSchemaChange, useSchemaPreview } from "./schema-change";
import type { ReadySchemaPreview, SchemaChange } from "./schema-change-state";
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

/** Truthful about the rows: the table exists either way, and its own Import takes the rest. */
const announceImport = (object: CrmObject, total: number, done: SettledImportRun | null) => {
  switch (done?.phase) {
    case "imported": {
      toast.success(`${object.labelPlural} created with ${pluralize(total, "row")}`);
      return;
    }
    case "importStopped": {
      const imported = total - done.rest.rows.length;
      toast.success(
        `${object.labelPlural} created with ${formatCount(imported)} of ${pluralize(total, "row")}`,
      );
      return;
    }
    case "importFailed": {
      toast.error(`${object.labelPlural} created, but its rows weren't all imported`, {
        description:
          done.index === null ? done.message : `Line ${lineOf(done.index)}: ${done.message}`,
      });
      return;
    }
    case "importUnconfirmed": {
      toast.error(`${object.labelPlural} created, but its rows weren't all imported`, {
        description: `${lineSpanText(done.lines)} may have been saved: look in the table before importing them again.`,
      });
      return;
    }
    case undefined:
    case "idle":
    case "checked":
    case "checkFailed": {
      toast.error(`${object.labelPlural} created, but its rows weren't all imported`);
      return;
    }
    default: {
      return done satisfies never;
    }
  }
};

/** At the dialog's root, so it can refuse a dismissal while the table is created or filled. */
const useCreateTable = (close: () => void) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const schemaChange = useSchemaChange();
  const importRun = useImportRun();
  // Neither unmounts with the form, so a reopened dialog would show the last refusal or run.
  const finish = () => {
    schemaChange.reset();
    importRun.stop();
    close();
  };
  const submit = async (
    preview: ReadySchemaPreview,
    csv: CsvFile | null,
    columns: readonly NewColumn[],
  ) => {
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
        finish();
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
      ).map((values, index) => ({ index, values }));
      const done = await importRun.start({
        mode: "import",
        object: object.id,
        options: { onConflict: "error" },
        rows,
      });
      announceImport(object, rows.length, done);
    } else {
      toast.success(`${object.labelPlural} created`);
    }
    finish();
    router.push(objectHref(workspace, object.slug));
  };
  return {
    applying: schemaChange.applying,
    busy: schemaChange.applying || importRun.run.phase === "importing",
    finish,
    refusalOf: schemaChange.refusalOf,
    run: importRun.run,
    stop: importRun.stop,
    submit,
  };
};

type CreateTable = ReturnType<typeof useCreateTable>;

const CreateTableForm = ({
  creating,
  sources,
}: {
  creating: CreateTable;
  sources: readonly [DataSource, ...DataSource[]];
}) => {
  const [csv, setCsv] = useState<CsvFile | null>(null);
  const columns = useMemo(() => columnsOf(csv), [csv]);
  const { run } = creating;
  const [first] = sources;
  const defaultValues: NewTableDraft = {
    dataSource: first.id,
    label: "",
    schema: defaultSchemaOf(first),
    table: "",
  };
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ meta: { preview } }) => {
      if (preview.kind === "ready") {
        await creating.submit(preview, csv, columns);
      }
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
              {csv.name} · {pluralize(csv.table.rows.length, "row")},{" "}
              {pluralize(columns.length, "column")}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={creating.busy}
              onClick={() => setCsv(null)}
            >
              Remove
            </Button>
          </div>
        ) : (
          <CsvFileInput
            label="Start from a CSV file"
            disabled={creating.busy}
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
              disabled={creating.busy}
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
              disabled={creating.busy}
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
                disabled={creating.busy}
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
                disabled={creating.busy}
              />
            )}
          </form.AppField>
        ) : null}
        <SchemaPreviewPanel preview={preview} />
      </FieldGroup>
      <DialogFooter className="items-center">
        <FieldError className="mr-auto">{creating.refusalOf(preview)}</FieldError>
        {run.phase === "importing" ? (
          <Button
            type="button"
            variant="ghost"
            disabled={run.stopping}
            onClick={() => creating.stop()}
          >
            {run.stopping ? "Stopping…" : "Stop"}
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            disabled={creating.applying}
            onClick={() => creating.finish()}
          >
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={preview.kind !== "ready"} loading={creating.busy}>
          {run.phase === "importing"
            ? `Importing ${formatCount(run.done)} of ${pluralize(run.total, "row")}`
            : "Create table"}
        </Button>
      </DialogFooter>
    </form>
  );
};

const CreateTableBody = ({ creating }: { creating: CreateTable }) => {
  const workspace = useWorkspaceSlug();
  const sources = useQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const [first, ...rest] = (sources.data?.dataSources ?? []).filter((source) =>
    canChangeSchema(source.accessMode),
  );
  if (first) {
    return <CreateTableForm creating={creating} sources={[first, ...rest]} />;
  }
  if (sources.isPending) {
    return <Skeleton className="h-48 w-full" />;
  }
  return (
    <p className="text-sm text-muted-foreground">
      {`No data source allows schema changes: an admin connects one or sets its access to "${ACCESS_MODE_LABELS.schema_write}" in Settings → Data sources.`}
    </p>
  );
};

interface CreateTableDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * Offers only sources that allow schema changes; one changed since it was read is still refused
 * in the preview.
 */
export const CreateTableDialog = ({ onOpenChange, open }: CreateTableDialogProps) => {
  const creating = useCreateTable(() => onOpenChange(false));
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          onOpenChange(true);
        } else if (!creating.busy) {
          creating.finish();
        }
      }}
    >
      <DialogContent showCloseButton={!creating.busy}>
        {open ? <CreateTableBody creating={creating} /> : null}
      </DialogContent>
    </Dialog>
  );
};
