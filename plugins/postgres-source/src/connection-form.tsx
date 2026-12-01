"use client";

import type { Bridge } from "@repo/contract/bridge/bridge-schema";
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
import { isComputerHost } from "@repo/contract/data-source/host-kind";
import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import { useHost } from "@repo/plugin-sdk/app";
import type { DataSourceFormProps } from "@repo/plugin-sdk/contributions/data-source-types";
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
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useState } from "react";

import type { ConnectionDraft, ConnectionRoute, SavePlan, TestPlan } from "./connection-draft.ts";
import {
  DRAFT_FIELDS,
  draftOfPasted,
  draftOfSource,
  EMPTY_CONNECTION,
  routedFill,
  routeOfHost,
  savePlan,
  testPlan,
} from "./connection-draft.ts";
import type { ConnectionFill } from "./connection-string.ts";
import { parseConnectionString } from "./connection-string.ts";
import { failureQuestion } from "./failure-question.ts";
import { NOT_OPENED, PasteConnection, readingOf } from "./paste-connection.tsx";
import { TestResultPanel, Warning } from "./test-result.tsx";

const SSL_MODES: { description: string; label: string; value: PostgresSslMode }[] = [
  {
    description: "Encrypts and checks the server's certificate and host name.",
    label: "Verify (recommended)",
    value: "verify-full",
  },
  {
    description:
      "No encryption. For development, or a database on a computer, reached on its own network.",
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
      "Only a computer reaches it (localhost, a private, VPN or Tailscale address, a tunnel's port): its bridge runs every statement there.",
    label: "On a computer",
    value: "bridge",
  },
];

const BRIDGE_LABELS: Record<Bridge["status"]["state"], string> = {
  expired: "pairing expired",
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
      onValueChange={(next) => {
        onChange(next);
      }}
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

const routeNote = (host: string, chosen: Bridge | undefined) => {
  const named = host.trim();

  if (!isComputerHost(named)) {
    return null;
  }

  const where = chosen === undefined ? "a computer on its network" : chosen.name;

  return `${named} is a local address, so it's reached from ${where}, whose bridge runs its statements.`;
};

const BridgeChoice = ({
  bridges,
  disabled,
  error,
  host,
  onChoose,
  value,
}: {
  bridges: readonly Bridge[];
  disabled: boolean;
  error: string | null;
  host: string;
  onChoose: (bridge: Bridge) => void;
  value: string;
}) => {
  const chosen = bridges.find((bridge) => bridge.id === value);
  const note = routeNote(host, chosen);

  return (
    <Field>
      <FieldLabel htmlFor="connection-bridge">Computer</FieldLabel>
      <ItemSelect
        id="connection-bridge"
        className="w-full"
        disabled={disabled || bridges.length === 0}
        items={bridges.map((bridge) => ({
          label: `${bridge.name} (${BRIDGE_LABELS[bridge.status.state]})`,
          value: bridge.id,
        }))}
        placeholder={bridges.length === 0 ? "No computer yet" : "Choose a computer…"}
        value={value === "" ? null : value}
        onValueChange={(id) => {
          const picked = bridges.find((bridge) => bridge.id === id);

          if (picked) {
            onChoose(picked);
          }
        }}
      />
      <FieldDescription>
        {bridges.length === 0
          ? "No computer is paired yet. On a Mac, open the Mac app and choose Use this Mac in Settings → Data sources; on any other computer or a server, run pnpm bridge there."
          : (note ??
            "The computer that reaches the host and port below: its bridge connects there, and keeps the database's password.")}
        {bridges.length > 1 && value === "" ? " Pick the one that reaches it." : null}
      </FieldDescription>
      {error === null ? null : <FieldError>{error}</FieldError>}
    </Field>
  );
};

const NO_BRIDGES: readonly Bridge[] = [];

const passwordNote = (bridged: boolean, secretsSet: boolean) => {
  if (bridged) {
    return "Sent to that computer and kept there, never on dataembed's server. Leave it blank to use the one it keeps, or for a database that asks none: it's asked for when needed.";
  }

  return secretsSet
    ? "Leave blank to keep the saved password. A new host, port, database, user, encryption, CA or access needs it again."
    : undefined;
};

const ConnectionFields = withForm({
  defaultValues: EMPTY_CONNECTION,
  props: {
    bridges: NO_BRIDGES,
    disabled: false,
    opened: NOT_OPENED,
    secretsSet: false,
  },
  render: ({ bridges, disabled, form, opened, secretsSet }) => {
    const textProps = { autoComplete: "off", disabled, spellCheck: false };

    const pickOnlyComputer = (where: ConnectionRoute) => {
      const [only] = bridges;

      if (where === "bridge" && form.state.values.bridge === "" && bridges.length === 1 && only) {
        form.setFieldValue("bridge", only.id);
      }
    };

    const route = (host: string) => {
      if (form.getFieldMeta("route")?.isTouched === true) {
        return;
      }

      const where = routeOfHost(host);
      form.setFieldValue("route", where, { dontUpdateMeta: true });
      pickOnlyComputer(where);
    };

    const fill = (values: ConnectionFill) => {
      for (const field of TEXT_FIELDS) {
        const value = values[field];

        if (value !== undefined) {
          form.setFieldValue(field, value);
        }
      }

      const routed = routedFill(values);
      form.setFieldValue("sslMode", routed.sslMode);
      route(values.host ?? form.state.values.host);
    };

    const choose = (chosen: Bridge) => {
      form.setFieldValue("bridge", chosen.id);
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
              onChange={(where) => {
                field.handleChange(where);
                pickOnlyComputer(where);
              }}
            />
          )}
        </form.Field>
        <form.Subscribe
          selector={(state) => ({
            bridged: state.values.route === "bridge",
            host: state.values.host,
          })}
        >
          {({ bridged, host }) =>
            bridged ? (
              <form.Field name="bridge">
                {(field) => (
                  <BridgeChoice
                    bridges={bridges}
                    disabled={disabled}
                    error={
                      field.state.meta.errors.length > 0 ? String(field.state.meta.errors[0]) : null
                    }
                    host={host}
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
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <form.AppField
            name="host"
            listeners={{
              onChange: ({ value }) => {
                route(value);
              },
              onChangeDebounceMs: 300,
            }}
          >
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
        <form.Subscribe selector={(state) => state.values.route === "bridge"}>
          {(bridged) => (
            <form.AppField name="password">
              {(field) => (
                <field.TextField
                  label={bridged ? "Password (optional)" : "Password"}
                  type="password"
                  placeholder={secretsSet && !bridged ? "••••••••" : ""}
                  description={passwordNote(bridged, secretsSet)}
                  {...textProps}
                />
              )}
            </form.AppField>
          )}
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

const onlyComputer = (draft: ConnectionDraft, bridges: readonly Bridge[]) => {
  const [only] = bridges;

  return draft.route === "bridge" && draft.bridge === "" && bridges.length === 1 && only
    ? { ...draft, bridge: only.id }
    : draft;
};

const openedFrom = (pasted: string | null) => {
  if (pasted === null) {
    return { fill: null, reading: NOT_OPENED };
  }

  const fill = parseConnectionString(pasted);

  return { fill, reading: readingOf(fill) };
};

export const ConnectionForm = ({ onClose, onSaved, pasted, source }: DataSourceFormProps) => {
  const { askCopilot, orpc, slug } = useHost();
  const [outcome, setOutcome] = useState<Outcome>(NO_OUTCOME);
  const listed = useQuery(orpc.bridges.list.queryOptions({ input: { workspace: slug } }));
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

  const tested = (result: TestConnectionResult) => {
    setOutcome({ kind: "tested", result });
  };

  const savedAs = (created: boolean) => (answer: { dataSource: DataSource } | undefined) => {
    if (answer) {
      onSaved({ created, dataSource: answer.dataSource });
    }
  };

  const test = useMutation(orpc.dataSources.test.mutationOptions({ ...inForm, onSuccess: tested }));

  const testConnection = useMutation(
    orpc.dataSources.testConnection.mutationOptions({ ...inForm, onSuccess: tested }),
  );

  const connect = useMutation(
    orpc.dataSources.connect.mutationOptions({ ...inForm, onSettled: savedAs(true) }),
  );

  const update = useMutation(
    orpc.dataSources.update.mutationOptions({ ...inForm, onSettled: savedAs(false) }),
  );

  const updateConnection = useMutation(
    orpc.dataSources.updateConnection.mutationOptions({ ...inForm, onSettled: savedAs(false) }),
  );

  const testing = test.isPending || testConnection.isPending;
  const busy = testing || connect.isPending || update.isPending || updateConnection.isPending;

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

      case "connect": {
        connect.mutate({ ...plan.input, workspace: slug });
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
    defaultValues: source
      ? draftOfSource(source)
      : onlyComputer(draftOfPasted(opened.fill), listed.data?.bridges ?? NO_BRIDGES),
    listeners: {
      onChange: () => {
        setOutcome(NO_OUTCOME);
      },
    },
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
          bridges={listed.data?.bridges ?? NO_BRIDGES}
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
