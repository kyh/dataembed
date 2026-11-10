"use client";

import type { ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { DatabaseIcon, GlobeIcon, PencilIcon, PlusIcon, WrenchIcon } from "lucide-react";
import { cn } from "cn";
import { ApprovalCard } from "@repo/ui/components/ai/approval-card";
import { TraceCode, TraceItem } from "@repo/ui/components/ai/trace";
import type { TraceStatus } from "@repo/ui/components/ai/trace";

import { agentToolNamed } from "@repo/contract/agent-catalog";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { Approval } from "@repo/contract/approval/approval-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { useHost } from "@repo/plugin-sdk/app";

import type { ToolCall, ToolCallState } from "./thread-state";
import { approvalGroups, describeToolCall } from "./tool-display";
import type { ApprovalValue, ToolIcon } from "./tool-display";

const TOOL_ICONS: Record<ToolIcon, ReactNode> = {
  add: <PlusIcon />,
  change: <PencilIcon />,
  outside: <GlobeIcon />,
  read: <DatabaseIcon />,
  tool: <WrenchIcon />,
};

const formatInput = (value: JsonValue | undefined) => {
  const text = value === undefined ? "" : JSON.stringify(value, null, 2);
  return text === "{}" ? "" : text;
};

const TRACE_STATUS: Record<ToolCallState, TraceStatus> = {
  awaitingApproval: "pending",
  awaitingConfirmation: "pending",
  denied: "denied",
  done: "done",
  failed: "error",
  running: "running",
};

export const ToolRow = ({ call }: { call: ToolCall }) => {
  const display = describeToolCall(call.name, call.input);
  const status = TRACE_STATUS[call.state];
  const labels: Record<TraceStatus, string> = {
    denied: display.denied,
    done: display.done,
    error: display.failed,
    pending: display.approval,
    running: display.running,
  };
  const input = formatInput(display.input);
  return (
    <TraceItem status={status} icon={TOOL_ICONS[display.icon]} label={labels[status]}>
      {input || call.result ? (
        <div className="flex flex-col gap-1.5">
          {input ? <TraceCode>{input}</TraceCode> : null}
          {call.result ? (
            <TraceCode className={cn(call.state === "failed" && "text-destructive")}>
              {call.result}
            </TraceCode>
          ) : null}
        </div>
      ) : null}
    </TraceItem>
  );
};

/**
 * Whole, since a person approves exactly this. A nested value takes the row's full width, so depth
 * doesn't squeeze it. A label breaks anywhere, or a long one would keep its full width as the
 * column's minimum. A list is numbered: its order and length can be what is approved.
 */
const ApprovalRows = ({ value }: { value: ApprovalValue }) => {
  switch (value.kind) {
    case "fields": {
      return (
        <dl className="grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-3 gap-y-1">
          {value.fields.map((field) => {
            const nested = field.value.kind === "fields" || field.value.kind === "list";
            return (
              <div key={field.key} className="contents">
                <dt className={cn("wrap-anywhere text-muted-foreground", nested && "col-span-2")}>
                  {field.label}
                </dt>
                <dd className={cn("min-w-0 wrap-break-word", nested && "col-span-2 border-l pl-2")}>
                  <ApprovalRows value={field.value} />
                </dd>
              </div>
            );
          })}
        </dl>
      );
    }
    case "list": {
      return (
        <ol className="flex list-decimal flex-col gap-1 pl-5 marker:text-muted-foreground">
          {value.items.map((item, index) => (
            <li key={index} className="min-w-0">
              <ApprovalRows value={item} />
            </li>
          ))}
        </ol>
      );
    }
    case "none": {
      return <span className="text-muted-foreground">{value.text}</span>;
    }
    default: {
      return <span className="whitespace-pre-wrap">{value.text}</span>;
    }
  }
};

const ProposedValues = ({ call }: { call: ToolCall }) => {
  const groups = approvalGroups(call.name, describeToolCall(call.name, call.input).input);
  if (groups.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2">
      {groups.map((group, index) => (
        <div key={index} className="flex flex-col gap-1 rounded-md bg-muted/60 p-2">
          {group.heading ? (
            <p className="text-xs font-medium text-muted-foreground">{group.heading}</p>
          ) : null}
          <ApprovalRows value={{ fields: group.fields, kind: "fields" }} />
        </div>
      ))}
    </div>
  );
};

/** A step the agent's policy asks about (a sandbox or web tool): the person allows or denies it. */
export const ToolConfirmation = ({ call, thread }: { call: ToolCall; thread: string }) => {
  const { orpc, slug } = useHost();
  const confirm = useMutation(orpc.agent.confirmTool.mutationOptions());
  const display = describeToolCall(call.name, call.input);
  // Answered until the thread echoes it, so the card can't be answered twice.
  const answer =
    confirm.variables?.toolUse === call.id && !confirm.isError ? confirm.variables.result : null;
  const respond = (result: "allow" | "deny") => {
    confirm.mutate({ result, thread, toolUse: call.id, workspace: slug });
  };
  return (
    <ApprovalCard
      title={display.approval}
      description="The copilot asks before it runs this."
      icon={TOOL_ICONS[display.icon]}
      approveLabel="Allow"
      responding={answer === "allow" ? "approve" : answer}
      onApprove={() => respond("allow")}
      onDeny={() => respond("deny")}
    >
      <ProposedValues call={call} />
    </ApprovalCard>
  );
};

/** While an approved change runs, so its outcome shows when it lands. */
const POLL_MS = 5000;

const byName = ({ decidedByName }: { decidedByName: string | null }) =>
  decidedByName ? ` by ${decidedByName}` : "";

const approvedLine = (approval: Extract<Approval, { status: "approved" }>) => {
  const { run } = approval;
  switch (run.state) {
    case "succeeded": {
      return `Approved${byName(approval)}: it ran.`;
    }
    case "running": {
      return `Approved${byName(approval)}: it's running.`;
    }
    case "failed": {
      return `Approved, but the change failed: ${run.error}`;
    }
    case "unknown": {
      return `Approved${byName(approval)}, but it stopped before saying whether it ran.`;
    }
    default: {
      throw run satisfies never;
    }
  }
};

const decidedLine = (approval: Exclude<Approval, { status: "pending" }>) => {
  switch (approval.status) {
    case "approved": {
      return approvedLine(approval);
    }
    case "rejected": {
      return `Rejected${byName(approval)}: it won't run.`;
    }
    case "expired": {
      return "Nobody approved it in time: it didn't run.";
    }
    default: {
      throw approval satisfies never;
    }
  }
};

/** Why this reader sees no Approve: what blocks them, or who decides. */
const waitingLine = ({ decide }: Extract<Approval, { status: "pending" }>) =>
  !decide.approve.ok && decide.reject.ok
    ? decide.approve.reason
    : `It can't be undone, so it waits for an owner or admin to approve it in ${AI_SETTINGS_LOCATION}.`;

export const HeldChange = ({ approvalId, call }: { approvalId: string; call: ToolCall }) => {
  const { applyAgentCalls, orpc, showError, slug } = useHost();
  const held = useQuery({
    ...orpc.approvals.get.queryOptions({ input: { approval: approvalId, workspace: slug } }),
    refetchInterval: (query) => {
      const shown = query.state.data?.approval;
      return shown?.status === "approved" && shown.run.state === "running" ? POLL_MS : false;
    },
  });
  const approve = useMutation(
    orpc.approvals.approve.mutationOptions({
      onSuccess: async ({ approval }) => {
        const { run } = approval;
        if (run.state === "failed") {
          showError(`Approved, but the change failed: ${run.error}`);
        }
        const path = agentToolNamed(call.name)?.path;
        if (path) {
          await applyAgentCalls([{ failed: run.state === "failed", path }]);
        }
      },
    }),
  );
  const reject = useMutation(orpc.approvals.reject.mutationOptions());
  const approval = held.data?.approval;
  if (approval === undefined) {
    return null;
  }
  if (approval.status !== "pending") {
    return <p className="text-xs text-muted-foreground">{decidedLine(approval)}</p>;
  }
  if (!approval.decide.approve.ok) {
    return <p className="text-xs text-muted-foreground">{waitingLine(approval)}</p>;
  }
  let responding: "approve" | "deny" | null = null;
  if (approve.isPending) {
    responding = "approve";
  } else if (reject.isPending) {
    responding = "deny";
  }
  return (
    <ApprovalCard
      title={approval.summary}
      description="It can't be undone. Approved, it runs at once as the copilot."
      tone="destructive"
      approveLabel="Approve and run"
      denyLabel="Reject"
      responding={responding}
      onApprove={() => approve.mutate({ approval: approval.id, workspace: slug })}
      onDeny={() => reject.mutate({ approval: approval.id, workspace: slug })}
    >
      <ProposedValues call={call} />
    </ApprovalCard>
  );
};
