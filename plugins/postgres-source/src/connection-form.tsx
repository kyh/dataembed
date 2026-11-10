"use client";

import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { DialogDescription, DialogFooter } from "@repo/ui/components/dialog";
import { FieldError, FieldGroup, FieldLegend, FieldSet } from "@repo/ui/components/field";
import { useAppForm, withForm } from "@repo/ui/lib/form";
import { cn } from "cn";

import { ACCESS_MODE_LABELS, canWriteRows } from "@repo/contract/data-source/data-source-schema";
import type {
  AccessMode,
  DataSource,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import { useHost } from "@repo/plugin-sdk/app";
import type { ConnectionFormProps } from "@repo/plugin-sdk/contributions/connection-forms";

import type { SavePlan, TestPlan } from "./connection-draft";
import {
  DRAFT_FIELDS,
  draftOfSource,
  EMPTY_CONNECTION,
  savePlan,
  testPlan,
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
    label: ACCESS_MODE_LABELS.read_only,
    value: "read_only",
  },
  {
    description: "Edits, new records and deletes in the grid change rows in your database.",
    label: ACCESS_MODE_LABELS.read_write,
    value: "read_write",
  },
  {
    description: "Also lets dataembed change the schema: add tables and columns.",
    label: ACCESS_MODE_LABELS.schema_write,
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

const ConnectionFields = withForm({
  defaultValues: EMPTY_CONNECTION,
  props: {
    disabled: false,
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
                  ? "Leave blank to keep the saved password. A new host, port, database, user, encryption, CA or access needs it again."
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
              <form.AppField name="ca">
                {(field) => (
                  <field.TextareaField
                    label="CA certificate (optional)"
                    description="For a server whose certificate comes from its own CA (managed providers publish theirs). When set, only this CA is trusted."
                    rows={4}
                    disabled={disabled}
                    spellCheck={false}
                    placeholder="-----BEGIN CERTIFICATE-----"
                    textareaClassName="field-sizing-fixed font-mono text-xs md:text-xs"
                  />
                )}
              </form.AppField>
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

type Outcome =
  | { kind: "none" }
  | { kind: "problem"; message: string }
  | { kind: "tested"; result: TestConnectionResult };

const NO_OUTCOME: Outcome = { kind: "none" };

export const ConnectionForm = ({ onSaved, source }: ConnectionFormProps) => {
  const { orpc, slug } = useHost();
  const id = useId();
  const [outcome, setOutcome] = useState<Outcome>(NO_OUTCOME);

  // The form says what failed itself, under its fields.
  const inForm = {
    meta: { errorToast: false },
    onError: (error: Error) => setOutcome({ kind: "problem", message: error.message }),
  } as const;
  const tested = (result: TestConnectionResult) => setOutcome({ kind: "tested", result });
  // On settling, once the save's reads are refreshed: whoever opens the source reads it current.
  const savedAs = (created: boolean) => (answer: { dataSource: DataSource } | undefined) => {
    if (answer) {
      onSaved({ created, dataSource: answer.dataSource });
    }
  };
  const test = useMutation(orpc.dataSources.test.mutationOptions({ ...inForm, onSuccess: tested }));
  const testConnection = useMutation(
    orpc.dataSources.testConnection.mutationOptions({ ...inForm, onSuccess: tested }),
  );
  const create = useMutation(
    orpc.dataSources.create.mutationOptions({ ...inForm, onSettled: savedAs(true) }),
  );
  const update = useMutation(
    orpc.dataSources.update.mutationOptions({ ...inForm, onSettled: savedAs(false) }),
  );
  const updateConnection = useMutation(
    orpc.dataSources.updateConnection.mutationOptions({ ...inForm, onSettled: savedAs(false) }),
  );
  const testing = test.isPending || testConnection.isPending;
  const busy = testing || create.isPending || update.isPending || updateConnection.isPending;

  const run = (plan: Exclude<SavePlan | TestPlan, { kind: "invalid" }>) => {
    if (plan.kind === "needsPassword") {
      setOutcome({ kind: "problem", message: plan.message });
      return;
    }
    setOutcome(NO_OUTCOME);
    switch (plan.kind) {
      case "test": {
        test.mutate({ ...plan.input, workspace: slug });
        break;
      }
      case "testConnection": {
        testConnection.mutate({ ...plan.input, workspace: slug });
        break;
      }
      case "create": {
        create.mutate({ ...plan.input, workspace: slug });
        break;
      }
      case "update": {
        update.mutate({ ...plan.input, workspace: slug });
        break;
      }
      case "updateConnection": {
        updateConnection.mutate({ ...plan.input, workspace: slug });
        break;
      }
      default: {
        plan satisfies never;
      }
    }
  };

  const form = useAppForm({
    // A save checks every field, edited or not: its errors show once it is pressed.
    canSubmitWhenInvalid: true,
    defaultValues: source ? draftOfSource(source) : EMPTY_CONNECTION,
    listeners: { onChange: () => setOutcome(NO_OUTCOME) },
    onSubmit: ({ value }) => {
      // The validator runs the same plan, so an invalid one never gets here; the guard narrows it.
      const plan = savePlan(value, source);
      if (plan.kind !== "invalid") {
        run(plan);
      }
    },
    validators: {
      onChange: ({ value }) => {
        const plan = savePlan(value, source);
        return plan.kind === "invalid" ? { fields: plan.errors } : undefined;
      },
    },
  });

  const runTest = () => {
    const plan = testPlan(form.state.values, source);
    if (plan.kind !== "invalid") {
      run(plan);
      return;
    }
    setOutcome(NO_OUTCOME);
    // A test checks the connection's own fields: their errors show, as a save's would.
    void form.validate("change");
    for (const field of DRAFT_FIELDS) {
      if (plan.errors[field] !== undefined) {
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
          secretsSet={
            source?.secretsSet === true && source.health.state !== "credentials_unreadable"
          }
        />
      </div>
      {outcome.kind === "tested" ? <TestResultPanel result={outcome.result} /> : null}
      {outcome.kind === "problem" ? <FieldError>{outcome.message}</FieldError> : null}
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
