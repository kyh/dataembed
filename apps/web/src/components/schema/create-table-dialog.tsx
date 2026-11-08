"use client";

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
import { sqlNameSchema, toSqlName } from "@repo/contract/schema/schema-op-schema";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import type { SchemaChange } from "./sql-preview";
import { SchemaPreviewPanel, useSchemaPreview } from "./sql-preview";

/** The column a new table starts with besides its key and `created_at`: the records' names. */
const NAME_COLUMN = { label: "Name", name: "name", type: "text" } as const;

interface NewTableDraft {
  dataSource: string;
  label: string;
  schema: string;
  table: string;
}

/** The schema a new table goes in by default: `public` when the source browses it. */
const defaultSchemaOf = (source: DataSource | undefined) =>
  source?.schemas.includes("public") ? "public" : (source?.schemas[0] ?? "public");

/** The change a draft makes, once its name and table are complete; else null. */
const changeOf = (draft: NewTableDraft): SchemaChange | null =>
  draft.label.trim() === "" || !sqlNameSchema.safeParse(draft.table).success
    ? null
    : {
        columns: [NAME_COLUMN],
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
  const first = sources.find((source) => source.accessMode === "schema_write") ?? sources[0];
  const defaultValues: NewTableDraft = {
    dataSource: first.id,
    label: "",
    schema: defaultSchemaOf(first),
    table: "",
  };
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      const change = changeOf(value);
      if (change === null) {
        return;
      }
      apply.mutate(
        { ...change, workspace },
        {
          onSuccess: ({ object }) => {
            toast.success(`${object.labelPlural} created`);
            onDone();
            router.push(objectHref(workspace, object.slug));
          },
        },
      );
    },
  });
  const draft = useStore(form.store, (state) => state.values);
  const source = sources.find((candidate) => candidate.id === draft.dataSource);
  const change = changeOf(draft);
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
          A table in your database, with an id, a created time and a Name column; it becomes an
          object. Add more fields from its grid.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup className="gap-4">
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
        <Button type="submit" disabled={!ready} loading={apply.isPending}>
          Create table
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
 * runs, then opens its records. A source that doesn't allow schema changes says so in the preview.
 */
export const CreateTableDialog = ({ onOpenChange, open }: CreateTableDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      {open ? <CreateTableBody onDone={() => onOpenChange(false)} /> : null}
    </DialogContent>
  </Dialog>
);
