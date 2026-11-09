"use client";

import { formatPinnedDateTime } from "@repo/datagrid/lib/data-grid-values";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";

import type { Approval, ApprovalStatus } from "@repo/contract/approval/approval-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { schemaChangeInput } from "@repo/contract/schema/schema-op-schema";
import { TimeAgo } from "@/components/app/time-ago";
import type { SchemaChange } from "@/components/schema/sql-preview";
import { SchemaPreviewPanel, useSchemaPreview } from "@/components/schema/sql-preview";

const STATUS_BADGE = {
  approved: { label: "Approved", variant: "secondary" },
  expired: { label: "Expired", variant: "outline" },
  pending: { label: "Waiting", variant: "default" },
  rejected: { label: "Rejected", variant: "outline" },
} as const satisfies Record<ApprovalStatus, { label: string; variant: string }>;

const REQUESTER_KIND = { agent: "Agent", api_key: "API key", oauth: "Connected app" };

const Decision = ({ approval }: { approval: Approval }) => {
  if (approval.status === "pending") {
    return (
      <span>
        Waits until{" "}
        <time dateTime={approval.expiresAt}>{formatPinnedDateTime(approval.expiresAt)}</time>
      </span>
    );
  }
  if (approval.status === "expired" || approval.decidedAt === null) {
    return <span>Nobody decided in time</span>;
  }
  return (
    <span>
      {approval.status === "approved" ? "Approved" : "Rejected"} by{" "}
      {approval.decidedByName ?? "a former member"} <TimeAgo value={approval.decidedAt} />
    </span>
  );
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

/** Once decided, no SQL preview: it would read the database as it is now, not as it was. */
const CallDetails = ({ approval }: { approval: Approval }) => {
  if (approval.input === null) {
    return null;
  }
  const change =
    approval.procedure === "schema.change" && approval.canApprove
      ? schemaChangeInput.safeParse(approval.input)
      : null;
  return (
    <>
      {change?.success ? <SchemaChangePreview change={change.data} /> : null}
      <InputDetails input={approval.input} procedure={approval.procedure} />
    </>
  );
};

export const ApprovalCard = ({
  approval,
  busy,
  onApprove,
  onReject,
}: {
  approval: Approval;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
}) => {
  const badge = STATUS_BADGE[approval.status];
  return (
    <article className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="font-medium break-words">{approval.summary}</h4>
          <p className="text-xs text-muted-foreground">
            {approval.requester.label} ({REQUESTER_KIND[approval.requester.kind]}) asked{" "}
            <TimeAgo value={approval.createdAt} /> · <Decision approval={approval} />
          </p>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      {approval.error === null ? null : (
        <p className="text-sm text-destructive">It ran and failed: {approval.error}</p>
      )}
      <CallDetails approval={approval} />
      {approval.canApprove || approval.canReject ? (
        <div className="flex flex-wrap justify-end gap-2">
          {approval.canReject ? (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onReject}>
              Reject
            </Button>
          ) : null}
          {approval.canApprove ? (
            <Button type="button" size="sm" disabled={busy} onClick={onApprove}>
              Approve and run
            </Button>
          ) : (
            <span className="self-center text-xs text-muted-foreground">
              Only someone who could make this change can approve it.
            </span>
          )}
        </div>
      ) : null}
    </article>
  );
};
