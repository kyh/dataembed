"use client";

import { agentToolNamed } from "@repo/contract/agent-catalog";
import { jsonText } from "@repo/contract/value/value-text";
import { ReadFallback, useApprovalDecisions, useHost } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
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
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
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
import { memo } from "react";
import type { ComponentProps, ReactElement } from "react";

import type { ToolCall } from "./thread-state.ts";
import {
  alwaysAllowNote,
  approvalGroups,
  describeToolCall,
  heldOutcome,
  heldRefetchMs,
} from "./tool-display.ts";
import type { ApprovalValue, ToolIcon, ToolLabel, ToolStatus } from "./tool-display.ts";

const IRREVERSIBLE_NOTE = "It can't be undone. Allowed, it runs at once as the copilot.";

const TOOL_ICONS: Record<ToolIcon, ReactElement> = {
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
      const exhaustive: never = status;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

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

  if (!input && (result === undefined || result === "")) {
    return line;
  }

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-1.5 text-xs">
        {input ? <ToolDetail>{input}</ToolDetail> : null}
        {result !== undefined && result !== "" ? (
          <ToolDetail className={cn(status === "error" && "text-destructive")}>{result}</ToolDetail>
        ) : null}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
};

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
          {group.heading !== null && group.heading !== "" ? (
            <p className="font-medium text-muted-foreground">{group.heading}</p>
          ) : null}
          <ApprovalRows value={{ fields: group.fields, kind: "fields" }} />
        </div>
      ))}
    </div>
  );
};

const HeldCall = ({
  approvalId,
  call,
  waitingOnly,
}: {
  approvalId: string;
  call: ToolCall;
  waitingOnly: boolean;
}) => {
  const { applyAgentCalls, orpc, showError, slug } = useHost();

  const held = readStateOf(
    useQuery({
      ...orpc.approvals.get.queryOptions({ input: { approvalId, workspace: slug } }),
      refetchInterval: (query) => heldRefetchMs(query.state.data?.approval),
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
  const decisions = useApprovalDecisions();

  if (waitingOnly && (held.kind !== "ready" || held.data.approval.status !== "pending")) {
    return null;
  }

  if (held.kind !== "ready") {
    return (
      <>
        <ToolRow call={call} status="pending" />
        {held.kind === "loading" ? null : <ReadFallback read={held} />}
      </>
    );
  }

  const { approval } = held.data;
  const responding = decisions.get(approval.id) ?? null;

  if (approval.status === "pending" && approval.decide.approve.ok) {
    const answering = responding !== null;

    const decide = (always: boolean) => {
      approve.mutate({ always, approvalId: approval.id, workspace: slug });
    };

    const description = [
      approval.affectedRecords === null ? null : `${approval.affectedRecords}.`,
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
        className="text-card-foreground"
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
            variant="secondary"
            size="sm"
            disabled={answering}
            loading={responding === "deny"}
            onClick={() => {
              reject.mutate({ approvalId: approval.id, workspace: slug });
            }}
          >
            Deny
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={answering}
            loading={responding === "alwaysAllow"}
            onClick={() => {
              decide(true);
            }}
          >
            Always allow
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={answering}
            loading={responding === "allowOnce"}
            onClick={() => {
              decide(false);
            }}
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
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto text-xs text-muted-foreground">{outcome.note}</p>
        {approval.status === "pending" && approval.decide.reject.ok ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={responding !== null}
            loading={responding === "deny"}
            onClick={() => {
              reject.mutate({ approvalId: approval.id, workspace: slug });
            }}
          >
            Deny
          </Button>
        ) : null}
      </div>
    </>
  );
};

const CallBlockImpl = ({
  call,
  waitingOnly = false,
}: {
  call: ToolCall;
  waitingOnly?: boolean;
}) => {
  const { step } = call;

  switch (step.kind) {
    case "held": {
      return <HeldCall approvalId={step.approvalId} call={call} waitingOnly={waitingOnly} />;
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
      const exhaustive: never = step;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/**
 * `waitingOnly` shows a held call just until it is decided.
 * A reply streams in delta by delta while the calls above it stay as they are.
 */
export const CallBlock = memo(CallBlockImpl);
