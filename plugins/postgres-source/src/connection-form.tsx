"use client";

import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { DialogDescription, DialogFooter } from "@repo/ui/components/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@repo/ui/components/field";
import { Textarea } from "@repo/ui/components/textarea";
import { toFieldErrors } from "@repo/ui/lib/field-errors";
import { useAppForm, withForm } from "@repo/ui/lib/form";
import { cn } from "cn";

import { canWriteRows } from "@repo/contract/data-source/data-source-schema";
import type {
  AccessMode,
  DataSource,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import type {
  ConnectionInput,
  PostgresSslMode,
} from "@repo/contract/data-source/postgres-connection";
import { useHost } from "@repo/plugin-sdk/app";
import type { ConnectionFormProps } from "@repo/plugin-sdk/contributions/connection-forms";

import type { ConnectionDraft } from "./connection-draft";
import {
  connectionOf,
  DRAFT_FIELDS,
  draftOfSource,
  EMPTY_CONNECTION,
  namedConnectionOf,
  postgresSettingsOf,
} from "./connection-draft";
import { TestResultPanel, Warning } from "./test-result";

const SSL_MODES: { description: string; label: string; value: PostgresSslMode }[] = [
  {
    description: "Encrypts and checks the server's certificate and host name.",
    label: "Verify (recommended)",
    value: "verify-full",
  },
  {
    description: "No encryption. For development only: refused in production.",
    label: "Off",
    value: "disable",
  },
];

const ACCESS_MODES: { description: string; label: string; value: AccessMode }[] = [
  {
    description: "dataembed only reads your rows.",
    label: "Read-only",
    value: "read_only",
  },
  {
    description: "Edits, new records and deletes in the grid change rows in your database.",
    label: "Read and write",
    value: "read_write",
  },
  {
    description: "Also lets dataembed change the schema: add tables and columns.",
    label: "Rows and schema",
    value: "schema_write",
  },
];

const ChoiceGroup = <T extends string>({
  choices,
  disabled,
  legend,
  name,
  onChange,
  value,
}: {
  choices: { description: string; label: string; value: T }[];
  disabled: boolean;
  legend: string;
  name: string;
  onChange: (value: T) => void;
  value: T;
}) => (
  <FieldSet className="gap-2">
    <FieldLegend variant="label">{legend}</FieldLegend>
    <div className={cn("grid gap-1.5", choices.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
      {choices.map((choice) => (
        <label
          key={choice.value}
          className={cn(
            "flex cursor-pointer flex-col gap-0.5 rounded-md border px-3 py-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50",
            choice.value === value ? "border-foreground/40 bg-accent/60" : "hover:bg-accent/30",
          )}
        >
          <span className="flex items-center gap-2 font-medium">
            <input
              type="radio"
              name={name}
              className="accent-primary"
              checked={choice.value === value}
              disabled={disabled}
              onChange={() => onChange(choice.value)}
            />
            {choice.label}
          </span>
          <span className="text-xs text-muted-foreground">{choice.description}</span>
        </label>
      ))}
    </div>
  </FieldSet>
);

/**
 * The connection details of a Postgres data source. A field shows what is wrong with it
 * (`namedConnectionOf`) once it was edited, tested or saved.
 */
const ConnectionFields = withForm({
  defaultValues: EMPTY_CONNECTION,
  props: {
    disabled: false,
    /** What the radio groups' names and the CA's input id start with (a `useId`). */
    id: "",
    /** Editing a source whose credentials are stored: blank keeps them, on the same endpoint. */
    secretsSet: false,
  },
  render: ({ disabled, form, id, secretsSet }) => {
    const textProps = { autoComplete: "off", disabled, spellCheck: false };
    return (
      <FieldGroup className="gap-4">
        <form.AppField name="name">
          {(field) => <field.TextField label="Name" placeholder="Production CRM" {...textProps} />}
        </form.AppField>
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <form.AppField name="host">
            {(field) => (
              <field.TextField label="Host" placeholder="db.example.com" {...textProps} />
            )}
          </form.AppField>
          <form.AppField name="port">
            {(field) => <field.TextField label="Port" inputMode="numeric" {...textProps} />}
          </form.AppField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <form.AppField name="database">
            {(field) => <field.TextField label="Database" placeholder="postgres" {...textProps} />}
          </form.AppField>
          <form.AppField name="username">
            {(field) => (
              <field.TextField label="User" placeholder="dataembed_reader" {...textProps} />
            )}
          </form.AppField>
        </div>
        <form.AppField name="password">
          {(field) => (
            <field.TextField
              label="Password"
              type="password"
              placeholder={secretsSet ? "••••••••" : ""}
              description={
                secretsSet
                  ? "Leave blank to keep the saved password. A new host, port, database, user, encryption or CA needs it again."
                  : undefined
              }
              {...textProps}
            />
          )}
        </form.AppField>
        <form.AppField name="schemas">
          {(field) => (
            <field.TextField
              label="Schemas"
              description="Comma-separated. Every table in these schemas can be browsed."
              {...textProps}
            />
          )}
        </form.AppField>
        <form.Field name="sslMode">
          {(field) => (
            <ChoiceGroup
              legend="Encryption (TLS)"
              name={`${id}-ssl`}
              choices={SSL_MODES}
              value={field.state.value}
              disabled={disabled}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values.sslMode === "verify-full"}>
          {(verifies) =>
            verifies ? (
              <form.Field name="ca">
                {(field) => {
                  const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
                  return (
                    <Field data-invalid={invalid}>
                      <FieldLabel htmlFor={`${id}-ca`}>CA certificate (optional)</FieldLabel>
                      <Textarea
                        id={`${id}-ca`}
                        name={field.name}
                        value={field.state.value}
                        rows={4}
                        disabled={disabled}
                        spellCheck={false}
                        placeholder="-----BEGIN CERTIFICATE-----"
                        className="field-sizing-fixed font-mono text-xs md:text-xs"
                        aria-invalid={invalid}
                        onBlur={field.handleBlur}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                      <FieldDescription>
                        For a server whose certificate comes from its own CA (managed providers
                        publish theirs). When set, only this CA is trusted.
                      </FieldDescription>
                      {invalid ? (
                        <FieldError errors={toFieldErrors(field.state.meta.errors)} />
                      ) : null}
                    </Field>
                  );
                }}
              </form.Field>
            ) : null
          }
        </form.Subscribe>
        <form.Field name="accessMode">
          {(field) => (
            <>
              <ChoiceGroup
                legend="Access"
                name={`${id}-access`}
                choices={ACCESS_MODES}
                value={field.state.value}
                disabled={disabled}
                onChange={field.handleChange}
              />
              {canWriteRows(field.state.value) ? (
                <Warning>
                  Anyone in this workspace — and agents with write access — can change and delete
                  rows
                  {field.state.value === "schema_write" ? ", and add tables and columns," : null} in
                  this database. Use a role that can only touch the schemas you connect.
                </Warning>
              ) : null}
            </>
          )}
        </form.Field>
      </FieldGroup>
    );
  },
});

const sameConnection = (draft: ConnectionDraft, source: DataSource) =>
  JSON.stringify({ ...draft, name: "", password: "" }) ===
  JSON.stringify({ ...draftOfSource(source), name: "", password: "" });

/**
 * Whether `connection` reaches the database `source` does, as the same user over the same TLS
 * (the stored password is never sent anywhere else).
 */
const sameEndpoint = (connection: ConnectionInput, source: DataSource) => {
  const stored = postgresSettingsOf(source);
  return (
    stored !== null &&
    connection.host === stored.host &&
    connection.port === stored.port &&
    connection.database === stored.database &&
    connection.username === stored.username &&
    connection.sslMode === stored.sslMode &&
    connection.ca === stored.ca
  );
};

/**
 * Connects a PostgreSQL database, or edits a stored connection, with a test before saving: the
 * body of the app's connect dialog (its description, fields and footer). Every mutation shows its
 * failure under the form rather than as a toast.
 */
export const ConnectionForm = ({ onSaved, source }: ConnectionFormProps) => {
  const { orpc, slug } = useHost();
  const id = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<TestConnectionResult | null>(null);

  // The form says what failed itself, under its fields.
  const inForm = {
    meta: { errorToast: false },
    onError: (error: Error) => setProblem(error.message),
  } as const;
  const saved = ({ dataSource }: { dataSource: DataSource }) =>
    onSaved({ created: false, dataSource });
  const test = useMutation(
    orpc.dataSources.test.mutationOptions({ ...inForm, onSuccess: setResult }),
  );
  const testConnection = useMutation(
    orpc.dataSources.testConnection.mutationOptions({ ...inForm, onSuccess: setResult }),
  );
  const create = useMutation(
    orpc.dataSources.create.mutationOptions({
      ...inForm,
      onSuccess: ({ dataSource }) => onSaved({ created: true, dataSource }),
    }),
  );
  // An edited source saves in one call, all of it or nothing: with a changed endpoint, password or
  // access mode through `updateConnection` (it tests them first, and the saved password never goes
  // to another host), which saves the name and schemas with them; else through `update`.
  const update = useMutation(
    orpc.dataSources.update.mutationOptions({ ...inForm, onSuccess: saved }),
  );
  const updateConnection = useMutation(
    orpc.dataSources.updateConnection.mutationOptions({ ...inForm, onSuccess: saved }),
  );
  const testing = test.isPending || testConnection.isPending;
  const busy = testing || create.isPending || update.isPending || updateConnection.isPending;

  const form = useAppForm({
    // A save checks every field, edited or not: its errors show once it is pressed.
    canSubmitWhenInvalid: true,
    defaultValues: source ? draftOfSource(source) : EMPTY_CONNECTION,
    listeners: {
      onChange: () => {
        setResult(null);
        setProblem(null);
      },
    },
    onSubmit: ({ value: draft }) => {
      setProblem(null);
      const checked = namedConnectionOf(draft);
      if (!checked.connection) {
        return;
      }
      const { accessMode, connection, name, schemas } = checked.connection;
      if (!source) {
        create.mutate({ ...checked.connection, workspace: slug });
        return;
      }
      const moved =
        draft.password !== "" ||
        !sameEndpoint(connection, source) ||
        accessMode !== source.accessMode;
      if (moved && draft.password === "") {
        setProblem("Enter the password to save the changed connection details or access.");
        return;
      }
      const changes = { dataSource: source.id, name, schemas, workspace: slug };
      if (moved) {
        updateConnection.mutate({ ...changes, accessMode, connection });
      } else {
        update.mutate(changes);
      }
    },
    validators: {
      onChange: ({ value }) => {
        const { errors } = namedConnectionOf(value);
        return errors === null ? undefined : { fields: errors };
      },
    },
  });

  const runTest = () => {
    setProblem(null);
    setResult(null);
    const draft = form.state.values;
    if (source && draft.password === "") {
      if (sameConnection(draft, source)) {
        test.mutate({ dataSource: source.id, workspace: slug });
      } else {
        setProblem("Enter the password to test the changed details.");
      }
      return;
    }
    const checked = connectionOf(draft);
    if (checked.connection) {
      testConnection.mutate({ ...checked.connection, workspace: slug });
      return;
    }
    // A test checks the connection's own fields: their errors show, as a save's would.
    void form.validate("change");
    for (const field of DRAFT_FIELDS) {
      if (checked.errors[field] !== undefined) {
        form.setFieldMeta(field, (meta) => ({ ...meta, isTouched: true }));
      }
    }
  };

  return (
    <form
      className="flex min-h-0 flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogDescription>
        Records stay in your database; dataembed reads them live and never copies rows. Use a
        dedicated role with access to only the tables you want here.
      </DialogDescription>
      <div className="-mx-6 min-h-0 overflow-y-auto px-6">
        <ConnectionFields
          form={form}
          id={id}
          disabled={busy}
          secretsSet={source?.secretsSet ?? false}
        />
      </div>
      {result ? <TestResultPanel result={result} /> : null}
      {problem ? <FieldError>{problem}</FieldError> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={runTest} loading={testing} disabled={busy}>
          Test connection
        </Button>
        <Button type="submit" loading={busy && !testing} disabled={busy}>
          {source ? "Save" : "Connect"}
        </Button>
      </DialogFooter>
    </form>
  );
};
