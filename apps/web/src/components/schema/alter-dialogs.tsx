"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  AlterColumnType,
  IndexMethod,
  ReferentialAction,
} from "@repo/contract/schema/schema-alter-schema";
import {
  ALTER_COLUMN_TYPES,
  expressionProblem,
  INDEX_METHODS,
  REFERENTIAL_ACTIONS,
} from "@repo/contract/schema/schema-alter-schema";
import { columnNameSchema, sqlNameSchema } from "@repo/contract/schema/schema-change-schema";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Field as FormField,
} from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";
import { useSelector } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import type { AlterOps } from "./schema-alter.tsx";
import { SchemaAlterDialog } from "./schema-alter.tsx";

type AlterObject = Pick<CrmObject, "dataSourceId" | "id" | "slug" | "sourceSchema" | "sourceTable">;

interface DialogProps {
  object: AlterObject;
  onDone?: () => void;
  onOpenChange: (open: boolean) => void;
}

const liveColumns = (fields: readonly Field[]) =>
  fields
    .filter(hasLiveColumn)
    .toSorted((a, b) => a.position - b.position)
    .map((field) => field.sourceColumn);

const optionalName = (name: string) => {
  const trimmed = name.trim();

  if (trimmed === "") {
    return { ok: true, value: undefined } as const;
  }

  return sqlNameSchema.safeParse(trimmed).success
    ? ({ ok: true, value: trimmed } as const)
    : ({ ok: false } as const);
};

const nameProblem = ({ value }: { value: string }) =>
  optionalName(value).ok
    ? undefined
    : "Use lowercase letters, digits and _, starting with a letter or _.";

const expressionError = ({ value }: { value: string }) =>
  value.trim() === "" ? undefined : (expressionProblem(value) ?? undefined);

const ColumnPicker = ({
  columns,
  label,
  onChange,
  value,
}: {
  columns: readonly string[];
  label: string;
  onChange: (next: string[]) => void;
  value: readonly string[];
}) => {
  const id = useId();

  return (
    <FieldSet>
      <FieldLegend variant="label">{label}</FieldLegend>
      <div className="grid max-h-48 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
        {columns.map((column) => (
          <FormField key={column} orientation="horizontal">
            <Checkbox
              id={`${id}-${column}`}
              checked={value.includes(column)}
              onCheckedChange={(checked) => {
                onChange(
                  checked ? [...value, column] : value.filter((chosen) => chosen !== column),
                );
              }}
            />
            <FieldLabel htmlFor={`${id}-${column}`} className="font-mono text-xs font-normal">
              {column}
            </FieldLabel>
          </FormField>
        ))}
      </div>
      {value.length > 1 ? (
        <p className="text-xs text-muted-foreground">In this order: {value.join(", ")}</p>
      ) : null}
    </FieldSet>
  );
};

const ACTION_LABELS = {
  cascade: "Delete them too (cascade)",
  no_action: "Refuse (no action)",
  restrict: "Refuse at once (restrict)",
  set_default: "Set the column to its default",
  set_null: "Set the column to null",
} as const satisfies Record<ReferentialAction, string>;

interface IndexDraft {
  method: IndexMethod;
  name: string;
  unique: boolean;
  where: string;
}

const NO_INDEX: IndexDraft = { method: "btree", name: "", unique: false, where: "" };

const AddIndexDialog = ({
  fields,
  object,
  onDone,
  onOpenChange,
}: DialogProps & { fields: readonly Field[] }) => {
  const [columns, setColumns] = useState<string[]>([]);

  const form = useAppForm({ defaultValues: NO_INDEX });

  const draft = useSelector(form.store, (state) => state.values);
  const name = optionalName(draft.name);
  const where = draft.where.trim();

  const ops: AlterOps | null =
    columns.length === 0 || !name.ok || (where !== "" && expressionProblem(where) !== null)
      ? null
      : [
          {
            columns,
            method: draft.method,
            name: name.value,
            op: "createIndex",
            unique: draft.unique,
            where: where === "" ? undefined : where,
          },
        ];

  return (
    <SchemaAlterDialog
      object={object}
      onDone={onDone}
      onOpenChange={onOpenChange}
      ops={ops}
      title="Add index"
      confirm="Create index"
      description={`On ${object.sourceSchema}.${object.sourceTable}. A big table is locked against writes while it builds.`}
    >
      <FieldGroup className="gap-4">
        <ColumnPicker
          columns={liveColumns(fields)}
          label="Columns"
          value={columns}
          onChange={setColumns}
        />
        <form.AppField name="unique">
          {(field) => <field.CheckboxField label="Unique: no two rows share these values" />}
        </form.AppField>
        <form.AppField name="method">
          {(field) => (
            <field.SelectField
              label="Method"
              options={INDEX_METHODS.map((method) => ({ label: method, value: method }))}
              triggerClassName="w-32"
            />
          )}
        </form.AppField>
        <form.AppField name="where" validators={{ onChange: expressionError }}>
          {(field) => (
            <field.TextField
              label="Only rows where (optional)"
              placeholder="deleted_at IS NULL"
              className="[&_input]:font-mono"
              spellCheck={false}
            />
          )}
        </form.AppField>
        <form.AppField name="name" validators={{ onChange: nameProblem }}>
          {(field) => (
            <field.TextField
              label="Name (optional)"
              placeholder="From the table and columns"
              className="[&_input]:font-mono"
              maxLength={63}
              spellCheck={false}
            />
          )}
        </form.AppField>
      </FieldGroup>
    </SchemaAlterDialog>
  );
};

const CONSTRAINT_KINDS = [
  { label: "Unique", value: "unique" },
  { label: "Check", value: "check" },
  { label: "Foreign key", value: "foreign_key" },
] as const;

type ConstraintKind = (typeof CONSTRAINT_KINDS)[number]["value"];

interface ConstraintDraft {
  column: string | null;
  expression: string;
  kind: ConstraintKind;
  name: string;
  onDelete: ReferentialAction;
  target: string | null;
}

const NO_CONSTRAINT: ConstraintDraft = {
  column: null,
  expression: "",
  kind: "unique",
  name: "",
  onDelete: "no_action",
  target: null,
};

const constraintOpsOf = (
  draft: ConstraintDraft,
  columns: readonly string[],
  target: Pick<CrmObject, "keyColumns" | "slug"> | undefined,
) => {
  const name = optionalName(draft.name);

  if (!name.ok) {
    return null;
  }

  switch (draft.kind) {
    case "unique": {
      return (
        columns.length === 0 ? null : [{ columns: [...columns], name: name.value, op: "addUnique" }]
      ) satisfies AlterOps | null;
    }

    case "check": {
      const expression = draft.expression.trim();

      return (
        expression === "" || expressionProblem(expression) !== null
          ? null
          : [{ expression, name: name.value, op: "addCheck" }]
      ) satisfies AlterOps | null;
    }

    case "foreign_key": {
      const key = target?.keyColumns;

      return (
        draft.column === null || !target || key?.length !== 1
          ? null
          : [
              {
                columns: [draft.column],
                name: name.value,
                onDelete: draft.onDelete,
                op: "addForeignKey",
                references: { columns: [...key], object: target.slug },
              },
            ]
      ) satisfies AlterOps | null;
    }

    default: {
      return draft.kind satisfies never;
    }
  }
};

const AddConstraintDialog = ({
  fields,
  object,
  onDone,
  onOpenChange,
}: DialogProps & { fields: readonly Field[] }) => {
  const workspace = useWorkspaceSlug();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const [columns, setColumns] = useState<string[]>([]);
  const available = liveColumns(fields);

  const form = useAppForm({ defaultValues: NO_CONSTRAINT });

  const draft = useSelector(form.store, (state) => state.values);

  const targets = (objects.data?.objects ?? []).filter(
    (candidate) =>
      candidate.dataSourceId === object.dataSourceId &&
      !candidate.missing &&
      candidate.keyColumns?.length === 1,
  );

  const target = targets.find((candidate) => candidate.slug === draft.target);

  return (
    <SchemaAlterDialog
      object={object}
      onDone={onDone}
      onOpenChange={onOpenChange}
      ops={constraintOpsOf(draft, columns, target)}
      title="Add constraint"
      confirm="Add constraint"
      description={`On ${object.sourceSchema}.${object.sourceTable}. Rows already there must meet it, or nothing changes.`}
    >
      <FieldGroup className="gap-4">
        <form.AppField name="kind">
          {(field) => (
            <field.SelectField label="Kind" options={CONSTRAINT_KINDS} triggerClassName="w-40" />
          )}
        </form.AppField>
        {draft.kind === "unique" ? (
          <ColumnPicker columns={available} label="Columns" value={columns} onChange={setColumns} />
        ) : null}
        {draft.kind === "check" ? (
          <form.AppField name="expression" validators={{ onChange: expressionError }}>
            {(field) => (
              <field.TextareaField
                label="Every row must meet"
                placeholder="amount >= 0"
                className="[&_textarea]:font-mono"
              />
            )}
          </form.AppField>
        ) : null}
        {draft.kind === "foreign_key" ? (
          <>
            <form.AppField name="column">
              {(field) => (
                <field.SelectField
                  label="Column"
                  options={available.map((column) => ({ label: column, value: column }))}
                />
              )}
            </form.AppField>
            <form.AppField name="target">
              {(field) => (
                <field.SelectField
                  label="Points at"
                  description="An object of the same data source, keyed by one column."
                  placeholder={objects.isPending ? "Loading…" : "Choose an object"}
                  options={targets.map((candidate) => ({
                    label: `${candidate.labelPlural} (${candidate.sourceTable}.${candidate.keyColumns?.join(", ") ?? ""})`,
                    value: candidate.slug,
                  }))}
                />
              )}
            </form.AppField>
            <form.AppField name="onDelete">
              {(field) => (
                <field.SelectField
                  label="When the row it points at is deleted"
                  options={REFERENTIAL_ACTIONS.map((action) => ({
                    label: ACTION_LABELS[action],
                    value: action,
                  }))}
                />
              )}
            </form.AppField>
          </>
        ) : null}
        <form.AppField name="name" validators={{ onChange: nameProblem }}>
          {(field) => (
            <field.TextField
              label="Name (optional)"
              placeholder="From the table and columns"
              className="[&_input]:font-mono"
              maxLength={63}
              spellCheck={false}
            />
          )}
        </form.AppField>
      </FieldGroup>
    </SchemaAlterDialog>
  );
};

const renamed = (schema: typeof columnNameSchema, value: string, current: string) => {
  const trimmed = value.trim();

  return trimmed !== current && schema.safeParse(trimmed).success ? trimmed : null;
};

const RenameColumnDialog = ({
  column,
  object,
  onDone,
  onOpenChange,
}: DialogProps & { column: string }) => {
  const form = useAppForm({ defaultValues: { to: column } });
  const to = useSelector(form.store, (state) => renamed(columnNameSchema, state.values.to, column));

  return (
    <SchemaAlterDialog
      object={object}
      onDone={onDone}
      onOpenChange={onOpenChange}
      ops={to === null ? null : [{ column, op: "renameColumn", to }]}
      title={`Rename the column ${column}`}
      confirm="Rename column"
      description="The field keeps its name and settings. SQL, views of the database and code that name the column by its old name stop working."
    >
      <form.AppField name="to" validators={{ onChange: columnNameSchema }}>
        {(field) => (
          <field.TextField
            label="New column name"
            autoFocus
            className="[&_input]:font-mono"
            maxLength={63}
            spellCheck={false}
          />
        )}
      </form.AppField>
    </SchemaAlterDialog>
  );
};

interface RetypeDraft {
  array: boolean;
  type: AlterColumnType | null;
}

const RetypeColumnDialog = ({
  column: retyped,
  object,
  onDone,
  onOpenChange,
}: DialogProps & { column: Pick<Field, "sourceColumn" | "isArray" | "sourceType"> }) => {
  const defaults: RetypeDraft = { array: retyped.isArray, type: null };
  const form = useAppForm({ defaultValues: defaults });

  const draft = useSelector(form.store, (state) => state.values);
  const column = retyped.sourceColumn;

  return (
    <SchemaAlterDialog
      object={object}
      onDone={onDone}
      onOpenChange={onOpenChange}
      ops={
        draft.type === null
          ? null
          : [{ array: draft.array, column, op: "setColumnType", type: draft.type }]
      }
      title={`Change ${column}'s type`}
      confirm="Change type"
      description={`It's ${retyped.sourceType}${retyped.isArray ? "[]" : ""} now. Each value is cast to the new type: one that doesn't convert refuses the whole change.`}
    >
      <FieldGroup className="gap-4">
        <form.AppField name="type">
          {(field) => (
            <field.SelectField
              label="New type"
              placeholder="Choose a type"
              options={ALTER_COLUMN_TYPES.map((type) => ({ label: type, value: type }))}
            />
          )}
        </form.AppField>
        <form.AppField name="array">
          {(field) => <field.CheckboxField label="An array of it" />}
        </form.AppField>
      </FieldGroup>
    </SchemaAlterDialog>
  );
};

const RenameTableDialog = ({ object, onDone, onOpenChange }: DialogProps) => {
  const form = useAppForm({ defaultValues: { to: object.sourceTable } });

  const to = useSelector(form.store, (state) =>
    renamed(sqlNameSchema, state.values.to, object.sourceTable),
  );

  return (
    <SchemaAlterDialog
      object={object}
      onDone={onDone}
      onOpenChange={onOpenChange}
      ops={to === null ? null : [{ op: "renameTable", to }]}
      title={`Rename the table ${object.sourceTable}`}
      confirm="Rename table"
      description="The object, its fields and views stay. SQL and code that name the table by its old name stop working."
    >
      <form.AppField name="to" validators={{ onChange: sqlNameSchema }}>
        {(field) => (
          <field.TextField
            label="New table name"
            autoFocus
            className="[&_input]:font-mono"
            maxLength={63}
            spellCheck={false}
          />
        )}
      </form.AppField>
    </SchemaAlterDialog>
  );
};

const TriggerButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <Button type="button" size="xs" variant="outline" onClick={onClick}>
    {label}
  </Button>
);

type Opened<Props> = Omit<Props, "onOpenChange">;

export const AddIndexButton = (props: Opened<Parameters<typeof AddIndexDialog>[0]>) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <TriggerButton
        label="Add index"
        onClick={() => {
          setOpen(true);
        }}
      />
      {open ? <AddIndexDialog {...props} onOpenChange={setOpen} /> : null}
    </>
  );
};

export const AddConstraintButton = (props: Opened<Parameters<typeof AddConstraintDialog>[0]>) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <TriggerButton
        label="Add constraint"
        onClick={() => {
          setOpen(true);
        }}
      />
      {open ? <AddConstraintDialog {...props} onOpenChange={setOpen} /> : null}
    </>
  );
};

export const RenameColumnButton = (props: Opened<Parameters<typeof RenameColumnDialog>[0]>) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <TriggerButton
        label="Rename column"
        onClick={() => {
          setOpen(true);
        }}
      />
      {open ? <RenameColumnDialog {...props} onOpenChange={setOpen} /> : null}
    </>
  );
};

export const RetypeColumnButton = (props: Opened<Parameters<typeof RetypeColumnDialog>[0]>) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <TriggerButton
        label="Change type"
        onClick={() => {
          setOpen(true);
        }}
      />
      {open ? <RetypeColumnDialog {...props} onOpenChange={setOpen} /> : null}
    </>
  );
};

export const RenameTableButton = (props: Opened<Parameters<typeof RenameTableDialog>[0]>) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <TriggerButton
        label="Rename table"
        onClick={() => {
          setOpen(true);
        }}
      />
      {open ? <RenameTableDialog {...props} onOpenChange={setOpen} /> : null}
    </>
  );
};
