"use client";

import type { ReactNode, Ref } from "react";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import { Message, MessageContent } from "@repo/ui/components/ai/message";
import { acceptsSend } from "@repo/ui/components/ai/prompt-input";
import type { PromptInputStatus } from "@repo/ui/components/ai/prompt-input";
import { Trace } from "@repo/ui/components/ai/trace";
import { Button } from "@repo/ui/components/button";

import type { AgentThread } from "@repo/contract/agent/agent-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

import { CopilotComposer } from "./copilot-composer";
import { CopilotError } from "./copilot-error";
import { CopilotMarkdown } from "./copilot-markdown";
import { CallBlock } from "./thread-items";
import { threadPhase } from "./thread-state";
import type { Outbox, ThreadItem, ThreadPhase, ToolCall } from "./thread-state";
import { useStickToBottom } from "./use-stick-to-bottom";
import { useThread } from "./use-thread";

type Block =
  | { item: Extract<ThreadItem, { kind: "message" }>; kind: "message" }
  | { calls: ToolCall[]; id: string; kind: "trace" };

const toBlocks = (items: readonly ThreadItem[]): Block[] => {
  const blocks: Block[] = [];
  for (const item of items) {
    const last = blocks.at(-1);
    if (item.kind === "message") {
      if (item.text.trim().length > 0) {
        blocks.push({ item, kind: "message" });
      }
    } else if (last?.kind === "trace") {
      last.calls.push(item.call);
    } else {
      blocks.push({ calls: [item.call], id: item.id, kind: "trace" });
    }
  }
  return blocks;
};

const NewConversationButton = ({ onNew }: { onNew: () => void }) => (
  <Button type="button" variant="outline" size="xs" className="w-fit" onClick={onNew}>
    <PlusIcon />
    New conversation
  </Button>
);

const Notice = ({ children, onNew }: { children: ReactNode; onNew?: () => void }) => (
  <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
    <p className="flex items-start gap-2">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
      <span className="min-w-0 wrap-break-word">{children}</span>
    </p>
    {onNew ? <NewConversationButton onNew={onNew} /> : null}
  </div>
);

const ENDED = "This conversation has ended.";

interface PhaseFooterProps {
  onNew: () => void;
  onRetry: () => void;
  phase: ThreadPhase;
}

const PhaseFooter = ({ onNew, onRetry, phase }: PhaseFooterProps) => {
  switch (phase.kind) {
    case "opening": {
      return <LoadingState label="Loading conversation" />;
    }
    case "working": {
      if (phase.showing === "reply") {
        return null;
      }
      return (
        <LoadingState label={phase.showing === "reconnecting" ? "Reconnecting" : "Thinking"} />
      );
    }
    case "waitingForPerson":
    case "ready": {
      return null;
    }
    case "failed": {
      return <Notice>{phase.message}</Notice>;
    }
    case "lost": {
      return (
        <CopilotError
          message="Couldn't follow this conversation."
          retryLabel="Try again"
          onRetry={onRetry}
        >
          <NewConversationButton onNew={onNew} />
        </CopilotError>
      );
    }
    case "ended": {
      return (
        <Notice onNew={onNew}>{phase.error === null ? ENDED : `${ENDED} ${phase.error}`}</Notice>
      );
    }
    case "outOfBudget": {
      return (
        <Notice onNew={onNew}>
          This conversation has spent its budget, so the copilot stopped. Start a new one to keep
          going.
        </Notice>
      );
    }
    default: {
      throw phase satisfies never;
    }
  }
};

const composerStatus = (
  phase: ThreadPhase,
  sending: boolean,
  stop: () => void,
): PromptInputStatus => {
  switch (phase.kind) {
    case "opening":
    case "ready":
    case "failed": {
      return sending ? { kind: "sending" } : { kind: "ready" };
    }
    case "working": {
      return { kind: "running", onStop: stop, sending };
    }
    case "waitingForPerson": {
      return { kind: "blocked", reason: "Allow or deny the step above first." };
    }
    case "lost": {
      return {
        kind: "blocked",
        reason: "Reconnect to this conversation first, or start a new one.",
      };
    }
    case "ended": {
      return { kind: "off", reason: ENDED };
    }
    case "outOfBudget": {
      return { kind: "off", reason: "This conversation has spent its budget." };
    }
    default: {
      throw phase satisfies never;
    }
  }
};

/** `onResend` only while the composer would take a message. */
const OutboxBubble = ({ onResend, outbox }: { onResend: (() => void) | null; outbox: Outbox }) => {
  switch (outbox.kind) {
    case "empty": {
      return null;
    }
    case "sending": {
      return (
        <Message from="user" className="opacity-60">
          <MessageContent>{outbox.text}</MessageContent>
        </Message>
      );
    }
    case "failed": {
      return (
        <>
          <Message from="user">
            <MessageContent>{outbox.text}</MessageContent>
          </Message>
          {onResend ? (
            <CopilotError message={outbox.message} retryLabel="Try again" onRetry={onResend} />
          ) : (
            <CopilotError message={outbox.message} />
          )}
        </>
      );
    }
    default: {
      throw outbox satisfies never;
    }
  }
};

interface ThreadConversationProps {
  composerRef: Ref<HTMLTextAreaElement>;
  onNew: () => void;
  thread: AgentThread;
}

export const ThreadConversation = ({ composerRef, onNew, thread }: ThreadConversationProps) => {
  const { resend, retry, send, sending, state, stop } = useThread(thread.id);
  const { contentRef, scrollRef, scrollToBottom } = useStickToBottom();
  const phase = threadPhase(state);
  const status = composerStatus(phase, sending, stop);
  const blocks = toBlocks(state.items);

  const sendMessage = (message: string, context: JsonObject) => {
    scrollToBottom();
    send(message, context);
  };
  const resendMessage = () => {
    scrollToBottom();
    resend();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div ref={contentRef} className="flex flex-col gap-5 px-3 py-4">
          {blocks.map((block) =>
            block.kind === "message" ? (
              <Message
                key={block.item.id}
                from={block.item.role === "person" ? "user" : "assistant"}
              >
                <MessageContent>
                  {block.item.role === "person" ? (
                    block.item.text
                  ) : (
                    <CopilotMarkdown streaming={block.item.streaming !== null}>
                      {block.item.text}
                    </CopilotMarkdown>
                  )}
                </MessageContent>
              </Message>
            ) : (
              <Trace key={block.id}>
                {block.calls.map((call) => (
                  <CallBlock
                    key={call.id}
                    answerable={phase.kind === "waitingForPerson"}
                    call={call}
                    thread={thread.id}
                  />
                ))}
              </Trace>
            ),
          )}
          <OutboxBubble
            outbox={state.outbox}
            onResend={acceptsSend(status) ? resendMessage : null}
          />
          <PhaseFooter phase={phase} onNew={onNew} onRetry={retry} />
        </div>
      </div>
      <div className="shrink-0 p-3 pt-0">
        <CopilotComposer inputRef={composerRef} onSend={sendMessage} status={status} />
      </div>
    </div>
  );
};
