"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { CircleCheckIcon, CircleXIcon, TriangleAlertIcon } from "lucide-react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { Textarea } from "@repo/ui/components/textarea";
import { cn } from "cn";

import type {
  AccessMode,
  ConnectionErrorKind,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import type { PostgresSslMode } from "@repo/contract/data-source/kinds/postgres";

import type { ConnectionDraft, ConnectionErrors } from "./connection-draft";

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
    description: "dataembed only reads. Fields you add (like AI fields) are stored in dataembed.",
    label: "Read-only (recommended)",
    value: "read_only",
  },
  {
    description: "Edits, new records and deletes in the grid change rows in your database.",
    label: "Read and write",
    value: "read_write",
  },
];

/** A caution about the connection: it works, but mind this. */
const Warning = ({ children }: { children: ReactNode }) => (
  <p className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
    <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
    <span>{children}</span>
  </p>
);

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
    <div className="grid gap-1.5 sm:grid-cols-2">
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

interface ConnectionFieldsProps {
  disabled: boolean;
  draft: ConnectionDraft;
  /** What is wrong with each field (`connectionOf`), shown under it. */
  errors: ConnectionErrors;
  onChange: (patch: Partial<ConnectionDraft>) => void;
  /** Editing a source whose credentials are stored: blank keeps them, on the same endpoint. */
  secretsSet: boolean;
}

/** The connection details of a Postgres data source. */
export const ConnectionFields = ({
  disabled,
  draft,
  errors,
  onChange,
  secretsSet,
}: ConnectionFieldsProps) => {
  const id = useId();
  const input = (
    key: keyof ConnectionDraft,
    label: string,
    extra: ReactNode = null,
    props = {},
  ) => (
    <Field data-invalid={errors[key] !== undefined}>
      <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
      <Input
        id={`${id}-${key}`}
        value={draft[key]}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={errors[key] !== undefined}
        onChange={(event) => onChange({ [key]: event.target.value })}
        {...props}
      />
      {extra}
      {errors[key] === undefined ? null : <FieldError>{errors[key]}</FieldError>}
    </Field>
  );
  return (
    <FieldGroup className="gap-4">
      {input("name", "Name", null, { placeholder: "Production CRM" })}
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        {input("host", "Host", null, { placeholder: "db.example.com" })}
        {input("port", "Port", null, { inputMode: "numeric" })}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {input("database", "Database", null, { placeholder: "postgres" })}
        {input("username", "User", null, { placeholder: "dataembed_reader" })}
      </div>
      {input(
        "password",
        "Password",
        secretsSet ? (
          <FieldDescription>
            Leave blank to keep the saved password. A new host, port, database, user, encryption or
            CA needs it again.
          </FieldDescription>
        ) : null,
        { placeholder: secretsSet ? "••••••••" : "", type: "password" },
      )}
      {input(
        "schemas",
        "Schemas",
        <FieldDescription>
          Comma-separated. Tables in these schemas can be imported.
        </FieldDescription>,
      )}
      <ChoiceGroup
        legend="Encryption (TLS)"
        name={`${id}-ssl`}
        choices={SSL_MODES}
        value={draft.sslMode}
        disabled={disabled}
        onChange={(sslMode) => onChange({ sslMode })}
      />
      {draft.sslMode === "verify-full" ? (
        <Field data-invalid={errors.ca !== undefined}>
          <FieldLabel htmlFor={`${id}-ca`}>CA certificate (optional)</FieldLabel>
          <Textarea
            id={`${id}-ca`}
            value={draft.ca}
            rows={4}
            disabled={disabled}
            spellCheck={false}
            placeholder="-----BEGIN CERTIFICATE-----"
            className="field-sizing-fixed font-mono text-xs md:text-xs"
            aria-invalid={errors.ca !== undefined}
            onChange={(event) => onChange({ ca: event.target.value })}
          />
          <FieldDescription>
            For a server whose certificate comes from its own CA (managed providers publish theirs).
            When set, only this CA is trusted.
          </FieldDescription>
          {errors.ca === undefined ? null : <FieldError>{errors.ca}</FieldError>}
        </Field>
      ) : null}
      <ChoiceGroup
        legend="Access"
        name={`${id}-access`}
        choices={ACCESS_MODES}
        value={draft.accessMode}
        disabled={disabled}
        onChange={(accessMode) => onChange({ accessMode })}
      />
      {draft.accessMode === "read_write" ? (
        <Warning>
          Anyone in this workspace — and agents with write access — can change and delete rows in
          this database. Use a role that can only touch the tables you import.
        </Warning>
      ) : null}
    </FieldGroup>
  );
};

const ERROR_TITLES: Record<ConnectionErrorKind, string> = {
  auth: "The user or password was rejected",
  blocked_host: "That host isn't allowed",
  database_not_found: "No database by that name",
  permission: "The user lacks a permission it needs",
  timeout: "The server didn't answer in time",
  tls: "The encrypted connection failed",
  unknown: "Couldn't connect",
  unreachable: "Couldn't reach the server",
};

/**
 * What a connection test found: the server (and whether it only allows reads) on success, with
 * what to mind; a plain reason on failure.
 */
export const TestResultPanel = ({ result }: { result: TestConnectionResult }) => (
  <output aria-live="polite" className="flex flex-col gap-2">
    {result.ok ? (
      <>
        <div className="flex gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div>
            <p className="font-medium">Connected</p>
            <p className="text-xs text-muted-foreground">
              {result.server}
              {result.readOnly ? " · the server only allows reads" : ""}
            </p>
          </div>
        </div>
        {result.warnings.map((warning) => (
          <Warning key={warning.code}>{warning.message}</Warning>
        ))}
      </>
    ) : (
      <div className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
        <CircleXIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div>
          <p className="font-medium">{ERROR_TITLES[result.kind]}</p>
          <p className="text-xs text-muted-foreground">{result.message}</p>
        </div>
      </div>
    )}
  </output>
);
