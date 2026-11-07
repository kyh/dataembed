"use client";

import { memo } from "react";
import type { ReactNode } from "react";
import type { EveDynamicToolPart, EveMessage, EveMessagePart } from "eve/react";
import { BrainIcon, DatabaseIcon, GlobeIcon, PencilIcon, PlusIcon, WrenchIcon } from "lucide-react";
import { cn } from "cn";
import { ApprovalCard } from "@repo/ui/components/ai/approval-card";
import { Message, MessageContent, MessageFooter } from "@repo/ui/components/ai/message";
import { Trace, TraceCode, TraceItem } from "@repo/ui/components/ai/trace";
import type { TraceStatus } from "@repo/ui/components/ai/trace";

import { toolNameOf } from "@repo/contract/agent-catalog";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { updateLayoutInput } from "@repo/contract/layout/layout-schema";
import { z } from "zod";

import { CopilotMarkdown } from "./copilot-markdown";
import { LayoutApproval } from "./layout-approval";
import type { SessionLimit } from "./session-limit";
import { approvalGroups, describeToolCall } from "./tool-display";
import type { ApprovalValue, ToolIcon } from "./tool-display";

const TOOL_ICONS: Record<ToolIcon, ReactNode> = {
  add: <PlusIcon />,
  change: <PencilIcon />,
  outside: <GlobeIcon />,
  read: <DatabaseIcon />,
  tool: <WrenchIcon />,
};

/** Long tool results are cut in the trace; the model saw them whole. */
const MAX_DETAIL_CHARS = 4000;

/** eve types tool input and output as `unknown`; anything that isn't JSON renders as nothing. */
const toolInput = (part: EveDynamicToolPart): JsonValue | undefined =>
  jsonValueSchema.safeParse(part.input).data;

const toolOutput = (part: EveDynamicToolPart): JsonValue | undefined =>
  part.state === "output-available" ? jsonValueSchema.safeParse(part.output).data : undefined;

const textSchema = z.string();

/** A string as itself, anything else as JSON. */
const displayValue = (value: JsonValue, indent?: number) =>
  textSchema.safeParse(value).data ?? JSON.stringify(value, null, indent);

/** A tool value for the trace, cut when long; "" for nothing to show (none, or `{}`). */
const formatJson = (value: JsonValue | undefined) => {
  const text = value === undefined ? "" : displayValue(value, 2);
  if (text === "{}") {
    return "";
  }
  return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}\n…` : text;
};

const toolStatus = (part: EveDynamicToolPart): TraceStatus => {
  switch (part.state) {
    case "output-available": {
      return part.partial ? "running" : "done";
    }
    case "output-error": {
      return "error";
    }
    case "output-denied": {
      return "denied";
    }
    case "approval-responded": {
      return part.approval.approved === false ? "denied" : "running";
    }
    default: {
      return "running";
    }
  }
};

/** A call's input and output; its input with secrets masked (`describeToolCall`). */
const ToolDetail = ({
  part,
  shownInput,
}: {
  part: EveDynamicToolPart;
  shownInput: JsonValue | undefined;
}) => {
  const input = formatJson(shownInput);
  const output = formatJson(toolOutput(part));
  return (
    <div className="flex flex-col gap-1.5">
      {part.state === "output-error" ? <p className="text-destructive">{part.errorText}</p> : null}
      {input ? <TraceCode>{input}</TraceCode> : null}
      {output ? <TraceCode>{output}</TraceCode> : null}
    </div>
  );
};

const ToolRowImpl = ({ part }: { part: EveDynamicToolPart }) => {
  const display = describeToolCall(part.toolName, toolInput(part));
  const status = toolStatus(part);
  const labels: Record<TraceStatus, string> = {
    denied: display.denied,
    done: display.done,
    error: display.failed,
    pending: display.running,
    running: display.running,
  };
  const label = labels[status];
  return (
    <TraceItem status={status} icon={TOOL_ICONS[display.icon]} label={label}>
      <ToolDetail part={part} shownInput={display.input} />
    </TraceItem>
  );
};

/** Memoized: eve hands back a part it didn't change as the same object, so it isn't re-read. */
const ToolRow = memo(ToolRowImpl);

/**
 * A value of an approval card, whole: a person approves exactly this. A nested value takes the
 * row's full width below its label, so depth doesn't squeeze it into the value column. A label
 * breaks anywhere: one that only breaks at need keeps its full width as the column's minimum, and
 * a long attribute name would leave its value no room. A list is numbered, as its order and its
 * length can both be what is approved; its items are keyed by place, as the call lists them.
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

/**
 * What a call would do, field by field (`approvalGroups`). Secrets are already masked. Its groups
 * are keyed by place, in the order the call lists them: none has an id yet.
 */
const ProposedValues = ({
  input,
  toolName,
}: {
  input: JsonValue | undefined;
  toolName: string;
}) => {
  const groups = approvalGroups(toolName, input);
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

export interface ApprovalHandlers {
  /** Answers are blocked (resuming, or another answer in flight). */
  disabled: boolean;
  onRespond: (requestId: string, optionId: string, answer: "approve" | "deny") => void;
  /** Request ids answered but not yet settled by the server. */
  responding: ReadonlyMap<string, "approve" | "deny">;
}

/** The layout tool whose card shows the change as the page would read (`LayoutApproval`). */
const LAYOUTS_UPDATE = toolNameOf(["layouts", "update"]);

/**
 * eve holding a conversation at a session limit. No tool would run, so there is no input to lay
 * out: the prompt is what the person answers, and with the options it lists, as eve takes no
 * other answer.
 */
export const SessionLimitApproval = ({
  approvals,
  limit: {
    options: [proceed, stop],
    prompt,
    requestId,
  },
}: {
  approvals: ApprovalHandlers;
  limit: SessionLimit;
}) => (
  <ApprovalCard
    title="Session limit reached"
    description={prompt}
    approveLabel={proceed.label}
    denyLabel={stop.label}
    disabled={approvals.disabled}
    responding={approvals.responding.get(requestId) ?? null}
    onApprove={() => approvals.onRespond(requestId, proceed.id, "approve")}
    onDeny={() => approvals.onRespond(requestId, stop.id, "deny")}
  />
);

const ToolApproval = ({
  approvals,
  part,
}: {
  approvals: ApprovalHandlers;
  part: EveDynamicToolPart & { state: "approval-requested" };
}) => {
  const display = describeToolCall(part.toolName, toolInput(part));
  const request = part.toolMetadata?.eve?.inputRequest;
  const requestId = request?.requestId ?? part.approval.id;
  const options = request?.options ?? [];
  const approveId = options.find((option) => option.id === "approve")?.id ?? "approve";
  const denyId =
    options.find((option) => option.id === "cancel" || option.id === "deny")?.id ?? "cancel";
  const destructive = display.destructive || options.some((option) => option.style === "danger");
  const layoutChange =
    part.toolName === LAYOUTS_UPDATE ? updateLayoutInput.safeParse(display.input).data : undefined;
  return (
    <ApprovalCard
      title={display.approval}
      description="The copilot is waiting for your go-ahead."
      icon={TOOL_ICONS[display.icon]}
      tone={destructive ? "destructive" : "default"}
      approveLabel="Approve"
      disabled={approvals.disabled}
      responding={approvals.responding.get(requestId) ?? null}
      onApprove={() => approvals.onRespond(requestId, approveId, "approve")}
      onDeny={() => approvals.onRespond(requestId, denyId, "deny")}
    >
      {layoutChange ? (
        <LayoutApproval input={layoutChange} />
      ) : (
        <ProposedValues toolName={part.toolName} input={display.input} />
      )}
    </ApprovalCard>
  );
};

type Block =
  | { kind: "text"; part: EveMessagePart & { type: "text" } }
  | { kind: "trace"; parts: (EveMessagePart & { type: "dynamic-tool" | "reasoning" })[] }
  | { kind: "approval"; part: EveDynamicToolPart & { state: "approval-requested" } };

/**
 * Groups a reply's parts for layout: runs of tool calls and reasoning become one trace, text
 * stands on its own, and a call waiting for approval becomes a card. A session-limit prompt comes
 * as a tool part, but no tool runs and none ever finishes: `SessionLimitApproval` is its card.
 */
const toBlocks = (parts: readonly EveMessagePart[]): Block[] => {
  const blocks: Block[] = [];
  for (const part of parts) {
    if (
      part.type === "dynamic-tool" &&
      part.toolMetadata?.eve?.inputRequest?.kind === "session-limit"
    ) {
      continue;
    }
    if (part.type === "text") {
      if (part.text.trim().length > 0) {
        blocks.push({ kind: "text", part });
      }
    } else if (part.type === "dynamic-tool" && part.state === "approval-requested") {
      blocks.push({ kind: "approval", part });
    } else if (part.type === "dynamic-tool" || part.type === "reasoning") {
      if (part.type === "reasoning" && part.text.trim().length === 0) {
        continue;
      }
      const last = blocks.at(-1);
      if (last?.kind === "trace") {
        last.parts.push(part);
      } else {
        blocks.push({ kind: "trace", parts: [part] });
      }
    }
  }
  return blocks;
};

const ReasoningRow = ({ part }: { part: EveMessagePart & { type: "reasoning" } }) => (
  <TraceItem
    status={part.state === "streaming" ? "running" : "done"}
    icon={<BrainIcon />}
    label={part.state === "streaming" ? "Thinking" : "Thought it through"}
  >
    <p className="whitespace-pre-wrap">{part.text}</p>
  </TraceItem>
);

const partKey = (part: EveMessagePart, index: number) => {
  if (part.type === "dynamic-tool") {
    return part.toolCallId;
  }
  if (part.type === "text" || part.type === "reasoning") {
    return part.id ?? `${part.type}-${index}`;
  }
  return `${part.type}-${index}`;
};

interface AssistantMessageProps {
  approvals: ApprovalHandlers;
  message: EveMessage;
}

const AssistantMessageImpl = ({ approvals, message }: AssistantMessageProps) => {
  const blocks = toBlocks(message.parts);
  if (blocks.length === 0) {
    return null;
  }
  return (
    <Message from="assistant">
      <MessageContent>
        {blocks.map((block, index) => {
          if (block.kind === "text") {
            return (
              <CopilotMarkdown
                key={partKey(block.part, index)}
                streaming={block.part.state === "streaming"}
              >
                {block.part.text}
              </CopilotMarkdown>
            );
          }
          if (block.kind === "approval") {
            return (
              <ToolApproval key={block.part.toolCallId} approvals={approvals} part={block.part} />
            );
          }
          const [first] = block.parts;
          return (
            <Trace key={first ? partKey(first, index) : index}>
              {block.parts.map((part, partIndex) =>
                part.type === "reasoning" ? (
                  <ReasoningRow key={partKey(part, partIndex)} part={part} />
                ) : (
                  <ToolRow key={part.toolCallId} part={part} />
                ),
              )}
            </Trace>
          );
        })}
      </MessageContent>
    </Message>
  );
};

/**
 * One reply. Memoized: eve hands back the messages a streamed chunk didn't change as the same
 * objects, so only the message being written re-renders.
 */
export const AssistantMessage = memo(AssistantMessageImpl);

/** The text of a person's message (eve may split it into several text parts). */
export const userMessageText = (message: EveMessage) =>
  message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
    .trim();

const UserMessageImpl = ({ message }: { message: EveMessage }) => (
  <Message from="user">
    <MessageContent>{userMessageText(message)}</MessageContent>
    {message.metadata?.status === "failed" ? (
      <MessageFooter className="text-destructive">Not sent</MessageFooter>
    ) : null}
  </Message>
);

/** A person's message; memoized like `AssistantMessage`. */
export const UserMessage = memo(UserMessageImpl);
