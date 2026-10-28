"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { CircleCheckIcon, CircleXIcon, TriangleAlertIcon } from "lucide-react";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { cn } from "cn";

import type {
  AccessMode,
  ConnectionErrorKind,
  ConnectionInput,
  DataSource,
  SslMode,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";

export interface ConnectionDraft {
  accessMode: AccessMode;
  database: string;
  host: string;
  name: string;
  password: string;
  port: string;
  schemas: string;
  sslMode: SslMode;
  username: string;
}

export const EMPTY_CONNECTION: ConnectionDraft = {
  accessMode: "read_only",
  database: "",
  host: "",
  name: "",
  password: "",
  port: "5432",
  schemas: "public",
  sslMode: "verify-full",
  username: "",
};

/** A stored source as an editable draft; the password is write-only, so it starts blank. */
export const draftOfSource = (source: DataSource): ConnectionDraft => ({
  accessMode: source.accessMode,
  database: source.database ?? "",
  host: source.host ?? "",
  name: source.name,
  password: "",
  port: String(source.port ?? 5432),
  schemas: source.schemas.join(", "),
  sslMode: source.sslMode ?? EMPTY_CONNECTION.sslMode,
  username: source.username ?? "",
});

export const schemasOf = (text: string): string[] =>
  text
    .split(",")
    .map((schema) => schema.trim())
    .filter((schema) => schema !== "");

/** The connection details to send, or the first thing missing from them. */
export const connectionOf = (
  draft: ConnectionDraft,
): { connection: ConnectionInput; error: null } | { connection: null; error: string } => {
  const port = Number(draft.port);
  const schemas = schemasOf(draft.schemas);
  if (draft.host.trim() === "") {
    return { connection: null, error: "Enter the host." };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return { connection: null, error: "The port is a number from 1 to 65535." };
  }
  if (draft.database.trim() === "" || draft.username.trim() === "") {
    return { connection: null, error: "Enter the database and the user." };
  }
  if (schemas.length === 0) {
    return { connection: null, error: "List at least one schema." };
  }
  return {
    connection: {
      accessMode: draft.accessMode,
      database: draft.database.trim(),
      host: draft.host.trim(),
      password: draft.password,
      port,
      schemas,
      sslMode: draft.sslMode,
      username: draft.username.trim(),
    },
    error: null,
  };
};

const SSL_MODES: { description: string; label: string; value: SslMode }[] = [
  {
    description: "Encrypts and checks the server's certificate and host name. Use this.",
    label: "Verify (recommended)",
    value: "verify-full",
  },
  {
    description: "Encrypts without checking who answers — open to interception.",
    label: "Encrypt only",
    value: "require",
  },
  {
    description: "No encryption. Only for a database on a private network you trust.",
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
    <div className="grid gap-1.5 sm:grid-cols-3">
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
  onChange: (patch: Partial<ConnectionDraft>) => void;
  /** Editing a stored source: the password may stay blank to keep it, on the same endpoint. */
  passwordSet: boolean;
}

/** The connection details of a Postgres data source. */
export const ConnectionFields = ({
  disabled,
  draft,
  onChange,
  passwordSet,
}: ConnectionFieldsProps) => {
  const id = useId();
  const input = (
    key: keyof ConnectionDraft,
    label: string,
    extra: ReactNode = null,
    props = {},
  ) => (
    <Field>
      <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
      <Input
        id={`${id}-${key}`}
        value={draft[key]}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange({ [key]: event.target.value })}
        {...props}
      />
      {extra}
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
        passwordSet ? (
          <FieldDescription>
            Leave blank to keep the saved password. A new host, port, database, user or SSL mode
            needs it again.
          </FieldDescription>
        ) : null,
        { placeholder: passwordSet ? "••••••••" : "", type: "password" },
      )}
      {input(
        "schemas",
        "Schemas",
        <FieldDescription>
          Comma-separated. Tables in these schemas can be imported.
        </FieldDescription>,
      )}
      <ChoiceGroup
        legend="Encryption (SSL)"
        name={`${id}-ssl`}
        choices={SSL_MODES}
        value={draft.sslMode}
        disabled={disabled}
        onChange={(sslMode) => onChange({ sslMode })}
      />
      <ChoiceGroup
        legend="Access"
        name={`${id}-access`}
        choices={ACCESS_MODES}
        value={draft.accessMode}
        disabled={disabled}
        onChange={(accessMode) => onChange({ accessMode })}
      />
      {draft.accessMode === "read_write" ? (
        <p className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          Anyone in this workspace — and agents with write access — can change and delete rows in
          this database. Use a role that can only touch the tables you import.
        </p>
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
 * What a connection test found: the server and role on success, a plain reason on failure. For a
 * read-write connection, it also names the functions record writes need that the role can't run.
 */
export const TestResultPanel = ({
  accessMode,
  result,
}: {
  accessMode: AccessMode;
  result: TestConnectionResult;
}) => {
  if (!result.ok) {
    return (
      <div className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
        <CircleXIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div>
          <p className="font-medium">{ERROR_TITLES[result.kind]}</p>
          <p className="text-xs text-muted-foreground">{result.message}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
        <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <div>
          <p className="font-medium">Connected</p>
          <p className="text-xs text-muted-foreground">
            PostgreSQL {Math.floor(result.serverVersion / 10_000)}
            {result.readOnly ? " · the server only allows reads" : ""}
          </p>
        </div>
      </div>
      {accessMode === "read_write" && result.missingWriteFunctions.length > 0 ? (
        <p className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Record writes need functions this user can&apos;t run:{" "}
            {result.missingWriteFunctions.join(", ")}. Grant them with{" "}
            <code>GRANT EXECUTE ON FUNCTION … TO {"<user>"}</code>; until then, edits, new records,
            deletes and fields stored in Dataembed fail. Reads still work.
          </span>
        </p>
      ) : null}
      {result.overprivileged ? (
        <p className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          This user is a superuser or bypasses row-level security. Create a dedicated role with
          access to just the tables you want in dataembed.
        </p>
      ) : null}
    </div>
  );
};
