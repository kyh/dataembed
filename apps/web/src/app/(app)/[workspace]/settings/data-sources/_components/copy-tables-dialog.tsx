"use client";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type {
  CreateTableCopyInput,
  TableCopy,
  TableCopyMode,
} from "@repo/contract/table-copy/table-copy-schema";
import { formatCount, pluralize } from "@repo/contract/text";
import {
  COPY_TABLES_PARAM,
  dataSourceSettingsHref,
} from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useAppForm } from "@repo/ui/lib/form";
import { useSelector } from "@tanstack/react-form";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { CopyIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useId, useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

const MODES = [
  { label: "Copy into empty: refuse if a table is there", value: "into_empty" },
  { label: "Copy and replace: drop the target's tables first", value: "replace" },
] as const satisfies readonly { label: string; value: TableCopyMode }[];

const SELECTIONS = [
  { label: "Chosen tables", value: "tables" },
  { label: "A whole schema", value: "schema" },
] as const;

interface CopyDraft {
  from: string;
  kind: (typeof SELECTIONS)[number]["value"];
  mode: TableCopyMode;
  schema: string | null;
  target: string | null;
  targetSchema: string | null;
}

const selectionOf = (draft: CopyDraft, objects: readonly string[]) => {
  if (draft.kind === "schema") {
    return draft.schema === null
      ? null
      : ({ kind: "schema", schema: draft.schema } satisfies CreateTableCopyInput["select"]);
  }

  return objects.length === 0
    ? null
    : ({ kind: "tables", objects: [...objects] } satisfies CreateTableCopyInput["select"]);
};

const inputOf = (draft: CopyDraft, objects: readonly string[]) => {
  const select = selectionOf(draft, objects);

  if (draft.target === null || draft.targetSchema === null || select === null) {
    return null;
  }

  return {
    dataSource: draft.from,
    mode: draft.mode,
    select,
    target: draft.target,
    targetSchema: draft.targetSchema,
  } satisfies CreateTableCopyInput;
};

const usePlan = (input: CreateTableCopyInput | null) => {
  const workspace = useWorkspaceSlug();
  const text = input === null ? null : JSON.stringify(input);
  const [settledText] = useDebouncedValue(text, { wait: 300 });
  const settled = input !== null && settledText === text ? input : null;

  return useQuery({
    ...orpc.tableCopies.plan.queryOptions({
      input: settled === null ? skipToken : { ...settled, workspace },
    }),
    placeholderData: keepPreviousData,
  });
};

const Plan = ({ input }: { input: CreateTableCopyInput | null }) => {
  const plan = usePlan(input);

  if (input === null) {
    return <p className="text-xs text-muted-foreground">Choose what to copy and where.</p>;
  }

  if (plan.error) {
    return <FieldError>{plan.error.message}</FieldError>;
  }

  if (!plan.data) {
    return <Skeleton className="h-16 w-full" />;
  }

  const checking = plan.isPlaceholderData;

  return (
    <div
      className={cn("flex min-w-0 flex-col gap-2", checking && "opacity-60")}
      aria-busy={checking}
    >
      <ul className="max-h-48 divide-y overflow-y-auto rounded-md border text-xs">
        {plan.data.tables.map((table) => (
          <li key={table.from} className="flex flex-wrap items-center gap-x-2 px-3 py-1.5">
            <span className="font-mono">{table.from}</span>
            <span className="text-muted-foreground">→</span>
            <span className="font-mono">{table.to}</span>
            {table.approxRows === null ? null : (
              <span className="text-muted-foreground">
                about {formatCount(table.approxRows)} rows
              </span>
            )}
            {table.replaces ? (
              <span className="font-medium text-destructive">
                {input.mode === "replace" ? "dropped and replaced" : "already there"}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {checking ? null : <FieldError>{plan.data.refusal}</FieldError>}
    </div>
  );
};

const TablePicker = ({
  objects,
  onChange,
  value,
}: {
  objects: readonly { label: string; slug: string; table: string }[];
  onChange: (next: string[]) => void;
  value: readonly string[];
}) => {
  const id = useId();

  return (
    <FieldSet>
      <FieldLegend variant="label">Tables</FieldLegend>
      <div className="grid max-h-40 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
        {objects.map((object) => (
          <Field key={object.slug} orientation="horizontal">
            <Checkbox
              id={`${id}-${object.slug}`}
              checked={value.includes(object.slug)}
              onCheckedChange={(checked) => {
                onChange(
                  checked ? [...value, object.slug] : value.filter((slug) => slug !== object.slug),
                );
              }}
            />
            <FieldLabel htmlFor={`${id}-${object.slug}`} className="font-normal">
              {object.label}
              <span className="ml-1 font-mono text-xs text-muted-foreground">{object.table}</span>
            </FieldLabel>
          </Field>
        ))}
      </div>
    </FieldSet>
  );
};

const COPY_STATES = {
  failed: "Failed",
  interrupted: "Interrupted",
  running: "Copying…",
  succeeded: "Copied",
} as const satisfies Record<TableCopy["state"], string>;

const Progress = ({ started }: { started: TableCopy }) => {
  const workspace = useWorkspaceSlug();

  const status = useQuery({
    ...orpc.tableCopies.get.queryOptions({ input: { tableCopyId: started.id, workspace } }),
    initialData: { copy: started },
    refetchInterval: (query) => (query.state.data?.copy.state === "running" ? 1000 : false),
  });

  const { copy } = status.data;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <DialogHeader>
        <DialogTitle>
          {COPY_STATES[copy.state]} {pluralize(copy.tables.length, "table")} to {copy.to.name}
        </DialogTitle>
      </DialogHeader>
      <ul className="divide-y rounded-md border text-xs" aria-live="polite">
        {copy.tables.map((table) => (
          <li key={table.from} className="flex flex-wrap items-center gap-x-2 px-3 py-1.5">
            <span className="font-mono">{table.to}</span>
            <span className="text-muted-foreground">
              {table.rows === null ? "waiting" : `${formatCount(table.rows)} rows`}
            </span>
            {table.skippedForeignKeys.length > 0 ? (
              <span className="text-muted-foreground">
                left out: {table.skippedForeignKeys.join(", ")} (points at a table not copied)
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {copy.state === "interrupted" ? (
        <FieldError>
          The copy stopped before it finished, so its transaction rolled back: nothing of it stays.
          Start it again.
        </FieldError>
      ) : null}
      <FieldError>{copy.error}</FieldError>
      <DialogFooter>
        {copy.state === "succeeded" ? (
          <Link
            href={dataSourceSettingsHref(workspace, copy.to.id)}
            className="text-sm font-medium hover:underline"
          >
            Open {copy.to.name}
          </Link>
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          {copy.state === "running" ? "Close: it goes on" : "Done"}
        </DialogClose>
      </DialogFooter>
    </div>
  );
};

const CopyTablesForm = ({
  onOpenChange,
  origin,
  sources,
}: {
  onOpenChange: (open: boolean) => void;
  origin: DataSource;
  sources: readonly DataSource[];
}) => {
  const workspace = useWorkspaceSlug();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const [chosen, setChosen] = useState<string[]>([]);

  const copy = useMutation(
    orpc.tableCopies.create.mutationOptions({ meta: { errorToast: false } }),
  );

  const target = sources.find((source) => source.id !== origin.id);

  const defaults: CopyDraft = {
    from: origin.id,
    kind: "tables",
    mode: "into_empty",
    schema: origin.schemas[0] ?? null,
    target: target?.id ?? origin.id,
    targetSchema: (target ?? origin).schemas[0] ?? null,
  };

  const form = useAppForm({ defaultValues: defaults });
  const draft = useSelector(form.store, (state) => state.values);
  const from = sources.find((source) => source.id === draft.from) ?? origin;
  const to = sources.find((source) => source.id === draft.target);
  const input = inputOf(draft, chosen);
  const plan = usePlan(input);
  const ready = plan.data !== undefined && !plan.isPlaceholderData && plan.data.refusal === null;

  const tables = (objects.data?.objects ?? [])
    .filter((object) => object.dataSourceId === from.id && !object.missing)
    .map((object) => ({
      label: object.labelPlural,
      slug: object.slug,
      table: `${object.sourceSchema}.${object.sourceTable}`,
    }));

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      busy={copy.isPending}
      onClose={() => {
        copy.reset();
      }}
      onSubmit={() => {
        if (input !== null && ready) {
          copy.mutate({ ...input, workspace });
        }
      }}
      title="Copy tables"
      description="Their columns, keys, indexes and the foreign keys among them, then every row, in one transaction on the target. Nothing undoes it."
      className="sm:max-w-lg"
      done={copy.data ? <Progress started={copy.data.copy} /> : undefined}
      submit={
        <Button
          type="submit"
          variant={draft.mode === "replace" ? "destructive" : "default"}
          disabled={!ready}
          loading={copy.isPending}
        >
          {draft.mode === "replace" ? "Copy and replace" : "Copy"}
          {plan.data ? ` ${pluralize(plan.data.tables.length, "table")}` : ""}
        </Button>
      }
    >
      <FieldGroup className="gap-4">
        <form.AppField
          name="from"
          listeners={{
            onChange: ({ value }) => {
              setChosen([]);
              form.setFieldValue(
                "schema",
                sources.find((source) => source.id === value)?.schemas[0] ?? null,
              );
            },
          }}
        >
          {(field) => (
            <field.SelectField
              label="From"
              options={sources.map((source) => ({ label: source.name, value: source.id }))}
            />
          )}
        </form.AppField>
        <form.AppField name="kind">
          {(field) => <field.SelectField label="What" options={SELECTIONS} />}
        </form.AppField>
        {draft.kind === "tables" ? (
          <TablePicker objects={tables} value={chosen} onChange={setChosen} />
        ) : (
          <form.AppField name="schema">
            {(field) => (
              <field.SelectField
                label="Schema"
                options={from.schemas.map((schema) => ({ label: schema, value: schema }))}
              />
            )}
          </form.AppField>
        )}
        <form.AppField
          name="target"
          listeners={{
            onChange: ({ value }) => {
              form.setFieldValue(
                "targetSchema",
                sources.find((source) => source.id === value)?.schemas[0] ?? null,
              );
            },
          }}
        >
          {(field) => (
            <field.SelectField
              label="To"
              options={sources.map((source) => ({ label: source.name, value: source.id }))}
            />
          )}
        </form.AppField>
        <form.AppField name="targetSchema">
          {(field) => (
            <field.SelectField
              label="Into the schema"
              options={(to?.schemas ?? []).map((schema) => ({ label: schema, value: schema }))}
            />
          )}
        </form.AppField>
        <form.AppField name="mode">
          {(field) => (
            <field.SelectField label="If the target has a table of that name" options={MODES} />
          )}
        </form.AppField>
        <Plan input={input} />
        {copy.error ? <FieldError>{copy.error.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};

const showCopyTables = (shown: boolean) => {
  const params = new URLSearchParams(window.location.search);

  if (shown) {
    params.set(COPY_TABLES_PARAM, "");
  } else {
    params.delete(COPY_TABLES_PARAM);
  }

  const query = params.toString();
  window.history.replaceState(null, "", query === "" ? window.location.pathname : `?${query}`);
};

/** Offered to those who may copy; the plan says why a target can't take it. */
export const CopyTablesButton = ({ from }: { from: DataSource | null }) => {
  const workspace = useWorkspaceSlug();
  const mayCopy = useMayCall(["tableCopies", "create"]);
  const open = useSearchParams().has(COPY_TABLES_PARAM);
  const sources = useQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const origin = from ?? sources.data?.dataSources[0] ?? null;

  if (!mayCopy) {
    return null;
  }

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          showCopyTables(true);
        }}
      >
        <CopyIcon />
        Copy tables
      </Button>
      {open && sources.data && origin ? (
        <CopyTablesForm
          origin={origin}
          sources={sources.data.dataSources}
          onOpenChange={showCopyTables}
        />
      ) : null}
    </>
  );
};
