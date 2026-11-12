"use client";

import { formatPinnedDateTime } from "@repo/datagrid/lib/data-grid-values";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";

import type {
  Approval,
  ApprovalRun,
  ApprovalStatus,
} from "@repo/contract/approval/approval-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { schemaChangeInput } from "@repo/contract/schema/schema-op-schema";
import { TimeAgo } from "@/components/app/time-ago";
import { SchemaPreviewPanel, useSchemaPreview } from "@/components/schema/schema-change";
import type { SchemaChange } from "@/components/schema/schema-change-state";

type Pending = Extract<Approval, { status: "pending" }>;

const STATUS_BADGE = {
  expired: { label: "Expired", variant: "outline" },
  pending: { label: "Waiting", variant: "default" },
  rejected: { label: "Rejected", variant: "outline" },
} as const satisfies Record<
  Exclude<ApprovalStatus, "approved">,
  { label: string; variant: string }
>;

/** "Approved" only for a change that ran. */
const RUN_BADGE = {
  failed: { label: "Failed", variant: "destructive" },
  running: { label: "Running", variant: "default" },
  succeeded: { label: "Approved", variant: "secondary" },
  unknown: { label: "Outcome unknown", variant: "outline" },
} as const satisfies Record<ApprovalRun["state"], { label: string; variant: string }>;

const badgeOf = (approval: Approval) =>
  approval.status === "approved" ? RUN_BADGE[approval.run.state] : STATUS_BADGE[approval.status];

const REQUESTER_KIND = { agent: "Agent", api_key: "API key", oauth: "Connected app" };

const DecidedBy = ({ name, verb, when }: { name: string | null; verb: string; when: string }) => (
  <span>
    {verb} by {name ?? "a former member"} <TimeAgo value={when} />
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
      return <DecidedBy name={approval.decidedByName} verb="Approved" when={approval.decidedAt} />;
    }
    case "rejected": {
      return <DecidedBy name={approval.decidedByName} verb="Rejected" when={approval.decidedAt} />;
    }
    default: {
      throw approval satisfies never;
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
      throw run satisfies never;
    }
  }
};

const SchemaChangePreview = ({ change }: { change: SchemaChange }) => {
  const preview = useSchemaPreview(change);
  return <SchemaPreviewPanel preview={preview} />;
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

/** Only while it can be approved, a SQL preview: it reads the database as it is now. */
const CallDetails = ({ approval }: { approval: Approval }) => {
  if (approval.input === null) {
    return null;
  }
  const change =
    approval.procedure === "schema.change" &&
    approval.status === "pending" &&
    approval.decide.approve.ok
      ? schemaChangeInput.safeParse(approval.input)
      : null;
  return (
    <>
      {change?.success ? <SchemaChangePreview change={change.data} /> : null}
      <InputDetails input={approval.input} procedure={approval.procedure} />
    </>
  );
};

interface Respond {
  onApprove: () => void;
  onReject: () => void;
  /** A reject is on its way; an approve waits in its own confirm dialog. */
  responding: "reject" | null;
}

/** Nothing for a reader who decides neither way; otherwise what they may do, or why not. */
const Actions = ({
  decide,
  onApprove,
  onReject,
  responding,
}: Respond & { decide: Pending["decide"] }) => {
  if (!decide.approve.ok && !decide.reject.ok) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {decide.approve.ok ? null : (
        <span className="mr-auto text-xs text-muted-foreground">{decide.approve.reason}</span>
      )}
      {decide.reject.ok ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={responding === "reject"}
          onClick={onReject}
        >
          Reject
        </Button>
      ) : null}
      {decide.approve.ok ? (
        <Button type="button" size="sm" disabled={responding !== null} onClick={onApprove}>
          Approve and run
        </Button>
      ) : null}
    </div>
  );
};

export const ApprovalCard = ({ approval, ...respond }: Respond & { approval: Approval }) => {
  const badge = badgeOf(approval);
  return (
    <article className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="font-medium break-words">{approval.summary}</h4>
          {approval.targets === null ? null : (
            <p className="text-sm break-words text-muted-foreground">{approval.targets}</p>
          )}
          <p className="text-xs text-muted-foreground">
            {approval.requester.label} ({REQUESTER_KIND[approval.requester.kind]}) asked{" "}
            <TimeAgo value={approval.createdAt} /> · <Decision approval={approval} />
          </p>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      {approval.status === "approved" ? <RunOutcome run={approval.run} /> : null}
      <CallDetails approval={approval} />
      {approval.status === "pending" ? <Actions decide={approval.decide} {...respond} /> : null}
    </article>
  );
};
