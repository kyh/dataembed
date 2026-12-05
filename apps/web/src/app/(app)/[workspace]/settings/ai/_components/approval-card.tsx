"use client";

import type { CredentialKind } from "@repo/contract/access";
import { agentToolAt } from "@repo/contract/agent-catalog";
import type {
  Approval,
  ApprovalRun,
  ApprovalStatus,
} from "@repo/contract/approval/approval-schema";
import { hasRun } from "@repo/contract/approval/approval-schema";
import { schemaAlterInput } from "@repo/contract/schema/schema-alter-schema";
import { changeSchemaInput } from "@repo/contract/schema/schema-change-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { formatPinnedDateTime } from "@repo/datagrid/lib/data-grid-values";
import type { ApprovalDecision } from "@repo/plugin-sdk/app";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";

import { TimeAgo } from "#/components/app/time-ago.tsx";
import type { SchemaAlter, SchemaChange } from "#/components/schema/schema-change-state.ts";
import {
  SchemaPreviewPanel,
  useAlterPreview,
  useSchemaPreview,
} from "#/components/schema/schema-change.tsx";

type Pending = Extract<Approval, { status: "pending" }>;

type Ran = Extract<Approval, { run: ApprovalRun }>;

const STATUS_BADGE = {
  expired: { label: "Expired", variant: "outline" },
  pending: { label: "Waiting", variant: "default" },
  rejected: { label: "Denied", variant: "outline" },
} as const satisfies Record<
  Exclude<ApprovalStatus, Ran["status"]>,
  { label: string; variant: string }
>;

const RUN_BADGE = {
  failed: { label: "Failed", variant: "destructive" },
  running: { label: "Running", variant: "default" },
  succeeded: { label: "Allowed", variant: "secondary" },
  unknown: { label: "Outcome unknown", variant: "outline" },
} as const satisfies Record<ApprovalRun["state"], { label: string; variant: string }>;

const badgeOf = (approval: Approval) =>
  hasRun(approval) ? RUN_BADGE[approval.run.state] : STATUS_BADGE[approval.status];

const REQUESTER_KIND = {
  agent_session: "Agent",
  api_key: "API key",
  connected_app: "Connected app",
} as const satisfies Record<CredentialKind, string>;

const byName = (name: string | null) => name ?? "a former member";

const DecidedBy = ({ name, verb, when }: { name: string | null; verb: string; when: string }) => (
  <span>
    {verb} by {byName(name)} <TimeAgo value={when} />
  </span>
);

const Decision = ({ approval }: { approval: Approval }) => {
  switch (approval.status) {
    case "pending": {
      return (
        <span>
          Waits until{" "}
          <time dateTime={approval.expiresAt}>{formatPinnedDateTime(approval.expiresAt)}</time>
        </span>
      );
    }

    case "expired": {
      return <span>Nobody decided in time</span>;
    }

    case "approved": {
      return <DecidedBy name={approval.decidedByName} verb="Allowed" when={approval.decidedAt} />;
    }

    case "allowed": {
      return <span>Ran at once, always allowed by {byName(approval.decidedByName)}</span>;
    }

    case "rejected": {
      return <DecidedBy name={approval.decidedByName} verb="Denied" when={approval.decidedAt} />;
    }

    default: {
      const exhaustive: never = approval;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const RunOutcome = ({ run }: { run: ApprovalRun }) => {
  switch (run.state) {
    case "failed": {
      return <p className="text-sm text-destructive">It ran and failed: {run.error}</p>;
    }

    case "running": {
      return <p className="text-sm text-muted-foreground">It&apos;s running.</p>;
    }

    case "unknown": {
      return (
        <p className="text-sm text-muted-foreground">
          It stopped before saying whether it ran: check the change before asking for it again.
        </p>
      );
    }

    case "succeeded": {
      return run.outcome === null ? null : (
        <p className="text-sm text-muted-foreground">{run.outcome}</p>
      );
    }

    default: {
      const exhaustive: never = run;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const SchemaChangePreview = ({ change }: { change: SchemaChange }) => {
  const preview = useSchemaPreview(change);

  return <SchemaPreviewPanel preview={preview} />;
};

const SchemaAlterPreview = ({ alter }: { alter: SchemaAlter }) => {
  const preview = useAlterPreview(alter);

  return <SchemaPreviewPanel preview={preview} />;
};

const SchemaCallPreview = ({ input, procedure }: { input: JsonValue; procedure: string }) => {
  switch (procedure) {
    case "schema.change": {
      const change = changeSchemaInput.safeParse(input);

      return change.success ? <SchemaChangePreview change={change.data} /> : null;
    }

    case "schema.alter": {
      const alter = schemaAlterInput.safeParse(input);

      return alter.success ? <SchemaAlterPreview alter={alter.data} /> : null;
    }

    default: {
      return null;
    }
  }
};

const InputDetails = ({ input, procedure }: { input: JsonValue; procedure: string }) => (
  <details className="text-sm">
    <summary className="cursor-pointer text-muted-foreground">
      <code className="font-mono text-xs">{procedure}</code>
    </summary>
    <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">
      {JSON.stringify(input, null, 2)}
    </pre>
  </details>
);

const CallDetails = ({ approval }: { approval: Approval }) => {
  if (approval.input === null) {
    return null;
  }

  return (
    <>
      {approval.status === "pending" && approval.decide.approve.ok ? (
        <SchemaCallPreview input={approval.input} procedure={approval.procedure} />
      ) : null}
      <InputDetails input={approval.input} procedure={approval.procedure} />
    </>
  );
};

/** The decision on its way: its button shows it, and none can be pressed twice. */
type Responding = ApprovalDecision | null;

interface Respond {
  onAllowOnce: () => void;
  onAlwaysAllow: () => void;
  onDeny: () => void;
  responding: Responding;
}

const ALWAYS_LASTS = {
  agent_session: " Always allowed, it stops asking until its thread or job ends.",
  api_key: "",
  connected_app: "",
} as const satisfies Record<CredentialKind, string>;

const Actions = ({
  approval,
  onAllowOnce,
  onAlwaysAllow,
  onDeny,
  responding,
}: Respond & { approval: Pending }) => {
  const { approve, reject } = approval.decide;

  if (!approve.ok && !reject.ok) {
    return null;
  }

  const locked = responding !== null;
  const { kind, label } = approval.requester;
  const tool = agentToolAt(approval.procedure)?.summary ?? approval.procedure;
  const forWhom = ` “${tool}” for ${label}`;

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
      <span className="mr-auto min-w-0 grow basis-60 text-xs text-muted-foreground">
        {approve.ok
          ? `Runs at once as ${label}, and can't be undone.${ALWAYS_LASTS[kind]}`
          : approve.reason}
      </span>
      <div className="flex max-w-full min-w-0 items-center gap-2">
        {reject.ok ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={locked}
            loading={responding === "deny"}
            onClick={onDeny}
          >
            Deny
          </Button>
        ) : null}
        {approve.ok ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={locked}
              loading={responding === "alwaysAllow"}
              className="min-w-0 shrink gap-1"
              title={`Always allow${forWhom}`}
              onClick={onAlwaysAllow}
            >
              <span className="shrink-0">Always allow</span>
              <span className="truncate @max-xl:hidden">{forWhom}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={locked}
              loading={responding === "allowOnce"}
              onClick={onAllowOnce}
            >
              Allow once
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
};

export const ApprovalCard = ({ approval, ...respond }: Respond & { approval: Approval }) => {
  const badge = badgeOf(approval);

  return (
    <article className="@container flex flex-col gap-3 rounded-card border bg-fill-hover p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="text-title font-[560] break-words">{approval.summary}</h4>
          {approval.affectedRecords === null ? null : (
            <p className="text-sm break-words text-muted-foreground">{approval.affectedRecords}</p>
          )}
          <p className="text-xs text-muted-foreground">
            {approval.requester.label} ({REQUESTER_KIND[approval.requester.kind]}) asked{" "}
            <TimeAgo value={approval.createdAt} /> · <Decision approval={approval} />
          </p>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      {hasRun(approval) ? <RunOutcome run={approval.run} /> : null}
      <CallDetails approval={approval} />
      {approval.status === "pending" ? <Actions approval={approval} {...respond} /> : null}
    </article>
  );
};
