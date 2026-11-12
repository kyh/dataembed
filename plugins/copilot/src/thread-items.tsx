"use client";

import { memo } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { DatabaseIcon, GlobeIcon, PencilIcon, PlusIcon, WrenchIcon } from "lucide-react";
import { cn } from "cn";
import { ApprovalCard } from "@repo/ui/components/ai/approval-card";
import { TraceCode, TraceItem } from "@repo/ui/components/ai/trace";
import type { TraceStatus } from "@repo/ui/components/ai/trace";

import { agentToolNamed } from "@repo/contract/agent-catalog";
import { jsonText } from "@repo/contract/crm/value-text";
import { ReadFallback, useHost } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";

import type { ToolCall } from "./thread-state";
import { approvalGroups, describeToolCall, heldOutcome } from "./tool-display";
import type { ApprovalValue, ToolIcon } from "./tool-display";

const IRREVERSIBLE_NOTE = "It can't be undone. Approved, it runs at once as the copilot.";

const TOOL_ICONS: Record<ToolIcon, ReactNode> = {
  add: <PlusIcon />,
  change: <PencilIcon />,
  outside: <GlobeIcon />,
  read: <DatabaseIcon />,
  tool: <WrenchIcon />,
};

const ToolRow = ({
  call,
  result,
  status,
}: {
  call: ToolCall;
  result?: string;
  status: TraceStatus;
}) => {
  const display = describeToolCall(call.name, call.input);
  const labels: Record<TraceStatus, string> = {
    denied: display.denied,
    done: display.done,
    error: display.failed,
    pending: display.approval,
    running: display.running,
  };
  const shown = jsonText(call.input, 2);
  const input = shown === "{}" ? "" : shown;
  return (
    <TraceItem status={status} icon={TOOL_ICONS[display.icon]} label={labels[status]}>
      {input || result ? (
        <div className="flex flex-col gap-1.5">
          {input ? <TraceCode>{input}</TraceCode> : null}
          {result ? (
            <TraceCode className={cn(status === "error" && "text-destructive")}>{result}</TraceCode>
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
  const groups = approvalGroups(call.name, call.input);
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
const ToolConfirmation = ({ call, thread }: { call: ToolCall; thread: string }) => {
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

/**
 * A call held for approval follows it: the card while this person may approve it, else a row that
 * says what became of it. The decisions' effects live in the mutations' own options, so they run
 * after the card is gone.
 */
const HeldCall = ({ approvalId, call }: { approvalId: string; call: ToolCall }) => {
  const { applyAgentCalls, orpc, showError, slug } = useHost();
  const held = readStateOf(
    useQuery({
      ...orpc.approvals.get.queryOptions({ input: { approval: approvalId, workspace: slug } }),
      refetchInterval: (query) => {
        const shown = query.state.data?.approval;
        return shown?.status === "approved" && shown.run.state === "running" ? POLL_MS : false;
      },
    }),
  );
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
  // A failed poll keeps the answer it had (readStateOf): only a call with none shows why.
  if (held.kind !== "ready") {
    return (
      <>
        <ToolRow call={call} status="pending" />
        {held.kind === "loading" ? null : <ReadFallback read={held} />}
      </>
    );
  }
  const { approval } = held.data;
  if (approval.status === "pending" && approval.decide.approve.ok) {
    let responding: "approve" | "deny" | null = null;
    if (approve.isPending) {
      responding = "approve";
    } else if (reject.isPending) {
      responding = "deny";
    }
    return (
      <ApprovalCard
        title={approval.summary}
        description={[approval.targets, IRREVERSIBLE_NOTE].filter(Boolean).join(". ")}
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
  }
  const outcome = heldOutcome(approval);
  return (
    <>
      <ToolRow call={call} status={outcome.status} />
      <p className="text-xs text-muted-foreground">{outcome.note}</p>
    </>
  );
};

/** `answerable`: the turn waits on the person, so an ask is answered here; else it shows pending. */
const CallBlockImpl = ({
  answerable,
  call,
  thread,
}: {
  answerable: boolean;
  call: ToolCall;
  thread: string;
}) => {
  const { step } = call;
  switch (step.kind) {
    case "asking": {
      return answerable ? (
        <ToolConfirmation call={call} thread={thread} />
      ) : (
        <ToolRow call={call} status="pending" />
      );
    }
    case "held": {
      return <HeldCall approvalId={step.approvalId} call={call} />;
    }
    case "running": {
      return <ToolRow call={call} status="running" />;
    }
    case "denied": {
      return <ToolRow call={call} status="denied" />;
    }
    case "done": {
      return <ToolRow call={call} status="done" result={step.result} />;
    }
    case "failed": {
      return <ToolRow call={call} status="error" result={step.result} />;
    }
    default: {
      throw step satisfies never;
    }
  }
};

/** A reply streams in delta by delta while the calls above it stay as they are. */
export const CallBlock = memo(CallBlockImpl);
