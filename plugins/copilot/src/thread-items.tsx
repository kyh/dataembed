"use client";

import { memo } from "react";
import type { ComponentProps, ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  BanIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  CircleStopIcon,
  DatabaseIcon,
  GlobeIcon,
  PencilIcon,
  PlusIcon,
  ShieldQuestionIcon,
  WrenchIcon,
} from "lucide-react";
import { cn } from "cn";
import { Button } from "@repo/ui/components/button";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemMedia,
  ItemTitle,
} from "@repo/ui/components/item";
import { Spinner } from "@repo/ui/components/spinner";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@repo/ui/components/trace";

import { agentToolNamed } from "@repo/contract/agent-catalog";
import { jsonText } from "@repo/contract/crm/value-text";
import { ReadFallback, useHost } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";

import type { ToolCall } from "./thread-state";
import { alwaysAllowNote, approvalGroups, describeToolCall, heldOutcome } from "./tool-display";
import type { ApprovalValue, ToolIcon, ToolLabel, ToolStatus } from "./tool-display";

const IRREVERSIBLE_NOTE = "It can't be undone. Allowed, it runs at once as the copilot.";

const TOOL_ICONS: Record<ToolIcon, ReactNode> = {
  add: <PlusIcon />,
  change: <PencilIcon />,
  outside: <GlobeIcon />,
  read: <DatabaseIcon />,
  tool: <WrenchIcon />,
};

const StatusIcon = ({ icon, status }: { icon: ToolIcon; status: ToolStatus }) => {
  switch (status) {
    case "running": {
      return <Spinner />;
    }
    case "error": {
      return <CircleAlertIcon />;
    }
    case "denied": {
      return <BanIcon />;
    }
    case "stopped": {
      return <CircleStopIcon />;
    }
    case "pending": {
      return <CircleDashedIcon />;
    }
    case "done": {
      return TOOL_ICONS[icon];
    }
    default: {
      throw status satisfies never;
    }
  }
};

/** The trace line has no state of its own for a call done, denied or stopped: it shows plain. */
const LINE_STATUS: Record<ToolStatus, ComponentProps<typeof TraceLine>["status"]> = {
  denied: undefined,
  done: undefined,
  error: "error",
  pending: "pending",
  running: "running",
  stopped: undefined,
};

const STATUS_LABELS: Record<ToolStatus, ToolLabel> = {
  denied: "denied",
  done: "done",
  error: "failed",
  pending: "approval",
  running: "running",
  stopped: "stopped",
};

const ToolDetail = ({ className, ...props }: ComponentProps<"pre">) => (
  <pre
    className={cn(
      "max-h-48 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-snug whitespace-pre-wrap",
      className,
    )}
    {...props}
  />
);

const ToolRow = ({
  call,
  result,
  status,
}: {
  call: ToolCall;
  result?: string;
  status: ToolStatus;
}) => {
  const display = describeToolCall(call.name, call.input);
  const shown = jsonText(call.input, 2);
  const input = shown === "{}" ? "" : shown;
  const line = (
    <TraceLine status={LINE_STATUS[status]}>
      <TraceIcon>
        <StatusIcon icon={display.icon} status={status} />
      </TraceIcon>
      <TraceTitle className={cn(status === "denied" && "line-through decoration-1")}>
        {display[STATUS_LABELS[status]]}
      </TraceTitle>
    </TraceLine>
  );
  if (!input && !result) {
    return line;
  }
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-1.5 text-xs">
        {input ? <ToolDetail>{input}</ToolDetail> : null}
        {result ? (
          <ToolDetail className={cn(status === "error" && "text-destructive")}>{result}</ToolDetail>
        ) : null}
      </TraceCollapsibleContent>
    </TraceCollapsible>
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
    <div className="flex min-w-0 basis-full flex-col gap-2 pl-6.5 text-xs">
      {groups.map((group, index) => (
        <div key={index} className="flex flex-col gap-1 rounded-md bg-muted/60 p-2">
          {group.heading ? (
            <p className="font-medium text-muted-foreground">{group.heading}</p>
          ) : null}
          <ApprovalRows value={{ fields: group.fields, kind: "fields" }} />
        </div>
      ))}
    </div>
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
          showError(`Allowed, but the change failed: ${run.error}`);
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
    let responding: "allowOnce" | "alwaysAllow" | "deny" | null = null;
    if (approve.isPending) {
      responding = approve.variables.always === true ? "alwaysAllow" : "allowOnce";
    } else if (reject.isPending) {
      responding = "deny";
    }
    const answering = responding !== null;
    const decide = (always: boolean) =>
      approve.mutate({ always, approval: approval.id, workspace: slug });
    const description = [
      approval.targets === null ? null : `${approval.targets}.`,
      IRREVERSIBLE_NOTE,
      alwaysAllowNote(call.name),
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <Item
        render={<section aria-label="Approval required" />}
        variant="outline"
        size="sm"
        className="border-destructive/40 bg-card text-card-foreground shadow-xs"
      >
        <ItemMedia variant="icon" className="text-destructive">
          <ShieldQuestionIcon />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className="line-clamp-none wrap-break-word">{approval.summary}</ItemTitle>
          <ItemDescription className="line-clamp-none text-xs wrap-break-word">
            {description}
          </ItemDescription>
        </ItemContent>
        <ProposedValues call={call} />
        <ItemFooter className="flex-wrap justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={answering}
            loading={responding === "deny"}
            onClick={() => reject.mutate({ approval: approval.id, workspace: slug })}
          >
            Deny
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={answering}
            loading={responding === "alwaysAllow"}
            onClick={() => decide(true)}
          >
            Always allow
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={answering}
            loading={responding === "allowOnce"}
            onClick={() => decide(false)}
          >
            Allow once
          </Button>
        </ItemFooter>
      </Item>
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

const CallBlockImpl = ({ call }: { call: ToolCall }) => {
  const { step } = call;
  switch (step.kind) {
    case "held": {
      return <HeldCall approvalId={step.approvalId} call={call} />;
    }
    case "running": {
      return <ToolRow call={call} status="running" />;
    }
    case "done": {
      return <ToolRow call={call} status="done" result={step.result} />;
    }
    case "failed": {
      return <ToolRow call={call} status="error" result={step.result} />;
    }
    case "stopped": {
      return <ToolRow call={call} status="stopped" />;
    }
    default: {
      throw step satisfies never;
    }
  }
};

/** A reply streams in delta by delta while the calls above it stay as they are. */
export const CallBlock = memo(CallBlockImpl);
