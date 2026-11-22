"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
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
import { ItemSelect } from "@repo/ui/components/item-select";
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group";
import { useAppForm, withForm } from "@repo/ui/lib/form";
import { cn } from "cn";

import {
  ACCESS_MODE_LABELS,
  canWriteRows,
  connectionFailureOf,
} from "@repo/contract/data-source/data-source-schema";
import type {
  AccessMode,
  DataSource,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import type { Bridge } from "@repo/contract/bridge/bridge-schema";
import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import { useHost } from "@repo/plugin-sdk/app";
import type { ConnectionFormProps } from "@repo/plugin-sdk/contributions/connection-forms";

import type { ConnectionRoute, SavePlan, TestPlan } from "./connection-draft";
import {
  DRAFT_FIELDS,
  draftOfPasted,
  draftOfSource,
  EMPTY_CONNECTION,
  savePlan,
  testPlan,
} from "./connection-draft";
import type { ConnectionFill } from "./connection-string";
import { failureQuestion } from "./failure-question";
import { parseConnectionString } from "./connection-string";
import { NOT_OPENED, PasteConnection, readingOf } from "./paste-connection";
import { TestResultPanel, Warning } from "./test-result";

const SSL_MODES: { description: string; label: string; value: PostgresSslMode }[] = [
  {
    description: "Encrypts and checks the server's certificate and host name.",
    label: "Verify (recommended)",
    value: "verify-full",
  },
  {
    description:
      "No encryption. For development, or through a bridge whose network encrypts (StrongDM, Tailscale).",
    label: "Off",
    value: "disable",
  },
];

const ROUTES: { description: string; label: string; value: ConnectionRoute }[] = [
  {
    description: "dataembed connects to it over the internet.",
    label: "In the cloud",
    value: "direct",
  },
  {
    description:
      "Only a computer reaches it (localhost, StrongDM, Tailscale): its bridge runs every statement there.",
    label: "On a computer",
    value: "bridge",
  },
];

const BRIDGE_LABELS: Record<Bridge["status"]["state"], string> = {
  expired: "code expired",
  offline: "offline",
  online: "online",
  outdated: "needs an update",
  owner_left: "owner left",
  pairing: "waiting to pair",
  revoked: "revoked",
};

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
  onChange,
  value,
}: {
  choices: { description: string; label: string; value: T }[];
  disabled: boolean;
  legend: string;
  onChange: (value: T) => void;
  value: T;
}) => (
  <FieldSet className="gap-2">
    <FieldLegend variant="label">{legend}</FieldLegend>
    <RadioGroup<T>
      className={cn("gap-1.5", choices.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2")}
      disabled={disabled}
      value={value}
      onValueChange={(next) => onChange(next)}
    >
      {choices.map((choice) => (
        <label
          key={choice.value}
          className={cn(
            "flex cursor-pointer flex-col gap-0.5 rounded-md border px-3 py-2 text-sm",
            choice.value === value ? "border-foreground/40 bg-accent/60" : "hover:bg-accent/30",
          )}
        >
          <span className="flex items-center gap-2 font-medium">
            <RadioGroupItem value={choice.value} />
            {choice.label}
          </span>
          <span className="text-xs text-muted-foreground">{choice.description}</span>
        </label>
      ))}
    </RadioGroup>
  </FieldSet>
);

const TEXT_FIELDS = ["host", "port", "database", "username", "password"] as const;

const BridgeChoice = ({
  disabled,
  error,
  onChoose,
  value,
}: {
  disabled: boolean;
  error: string | null;
  onChoose: (bridge: Bridge) => void;
  value: string;
}) => {
  const { orpc, slug } = useHost();
  const listed = useQuery(orpc.bridges.list.queryOptions({ input: { workspace: slug } }));
  const bridges = listed.data?.bridges ?? [];

  return (
    <Field>
      <FieldLabel htmlFor="connection-bridge">Computer</FieldLabel>
      <ItemSelect
        id="connection-bridge"
        className="w-full"
        disabled={disabled || bridges.length === 0}
        items={bridges.map((bridge) => ({
          label: `${bridge.name} — ${bridge.target.host}:${bridge.target.port} (${BRIDGE_LABELS[bridge.status.state]})`,
          value: bridge.id,
        }))}
        placeholder={bridges.length === 0 ? "No computer yet" : "Choose a computer…"}
        value={value === "" ? null : value}
        onValueChange={(id) => {
          const chosen = bridges.find((bridge) => bridge.id === id);

          if (chosen) {
            onChoose(chosen);
          }
        }}
      />
      <FieldDescription>
        {bridges.length === 0
          ? "No computer is paired yet. On a Mac, open the Mac app and choose Use this Mac in Settings → Data sources; on another computer or a server, pair one under Bridges there and run pnpm bridge."
          : "Each is a computer, with the host and port it reaches: its bridge connects there and nowhere else."}
      </FieldDescription>
      {error === null ? null : <FieldError>{error}</FieldError>}
    </Field>
  );
};

const ConnectionFields = withForm({
  defaultValues: EMPTY_CONNECTION,
  props: {
    disabled: false,
    opened: NOT_OPENED,
    secretsSet: false,
  },
  render: ({ disabled, form, opened, secretsSet }) => {
    const textProps = { autoComplete: "off", disabled, spellCheck: false };

    const fill = (values: ConnectionFill) => {
      for (const field of TEXT_FIELDS) {
        const value = values[field];

        if (value !== undefined) {
          form.setFieldValue(field, value);
        }
      }

      if (values.sslMode) {
        form.setFieldValue("sslMode", values.sslMode);
      }
    };

    const choose = (chosen: Bridge) => {
      form.setFieldValue("bridge", chosen.id);
      form.setFieldValue("host", chosen.target.host);
      form.setFieldValue("port", String(chosen.target.port));
    };

    return (
      <FieldGroup className="gap-4">
        <form.Field name="route">
          {(field) => (
            <ChoiceGroup
              legend="Where is the database?"
              choices={ROUTES}
              value={field.state.value}
              disabled={disabled}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values.route === "bridge"}>
          {(bridged) =>
            bridged ? (
              <form.Field name="bridge">
                {(field) => (
                  <BridgeChoice
                    disabled={disabled}
                    error={
                      field.state.meta.errors.length > 0 ? String(field.state.meta.errors[0]) : null
                    }
                    value={field.state.value}
                    onChoose={choose}
                  />
                )}
              </form.Field>
            ) : null
          }
        </form.Subscribe>
        <PasteConnection disabled={disabled} onFill={fill} opened={opened} />
        <form.AppField name="name">
          {(field) => <field.TextField label="Name" placeholder="Production CRM" {...textProps} />}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.route === "bridge"}>
          {(bridged) => (
            <div className="grid grid-cols-[1fr_6rem] gap-3">
              <form.AppField name="host">
                {(field) => (
                  <field.TextField
                    label="Host"
                    placeholder="db.example.com"
                    {...textProps}
                    disabled={disabled || bridged}
                  />
                )}
              </form.AppField>
              <form.AppField name="port">
                {(field) => (
                  <field.TextField
                    label="Port"
                    inputMode="numeric"
                    {...textProps}
                    disabled={disabled || bridged}
                  />
                )}
              </form.AppField>
            </div>
          )}
        </form.Subscribe>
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
        <form.Subscribe selector={(state) => state.values.route === "bridge"}>
          {(bridged) =>
            bridged ? (
              <p className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                The password stays on that computer, never here: save it there with{" "}
                <code className="font-mono">pnpm bridge password</code>, or under This Mac in the
                Mac app.
              </p>
            ) : (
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
            )
          }
        </form.Subscribe>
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

const openedFrom = (pasted: string | null) => {
  if (pasted === null) {
    return { fill: null, reading: NOT_OPENED };
  }

  const fill = parseConnectionString(pasted);

  return { fill, reading: readingOf(fill) };
};

export const ConnectionForm = ({ onClose, onSaved, pasted, source }: ConnectionFormProps) => {
  const { askCopilot, orpc, slug } = useHost();
  const [outcome, setOutcome] = useState<Outcome>(NO_OUTCOME);
  const opened = openedFrom(source === null ? pasted : null);

  const inForm = {
    meta: { errorToast: false },
    onError: (error: Error) => {
      const failed = connectionFailureOf(error);
      setOutcome(
        failed ? { kind: "tested", result: failed } : { kind: "problem", message: error.message },
      );
    },
  } as const;

  const tested = (result: TestConnectionResult) => setOutcome({ kind: "tested", result });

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
    canSubmitWhenInvalid: true,
    defaultValues: source ? draftOfSource(source) : draftOfPasted(opened.fill),
    listeners: { onChange: () => setOutcome(NO_OUTCOME) },
    onSubmit: ({ value }) => {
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

  const askAbout = (failure: Extract<TestConnectionResult, { ok: false }>) => {
    askCopilot(failureQuestion(form.state.values, failure));
    onClose();
  };

  const runTest = () => {
    const plan = testPlan(form.state.values, source);

    if (plan.kind !== "invalid") {
      run(plan);

      return;
    }

    setOutcome(NO_OUTCOME);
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
          disabled={busy}
          opened={opened.reading}
          secretsSet={
            source?.secretsSet === true && source.health.state !== "credentials_unreadable"
          }
        />
      </div>
      {outcome.kind === "tested" ? (
        <TestResultPanel result={outcome.result} onAsk={askAbout} />
      ) : null}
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
