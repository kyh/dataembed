"use client";

import type { ReactNode, Ref } from "react";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import { Button } from "@repo/ui/components/button";
import { Message, MessageContent } from "@repo/ui/components/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@repo/ui/components/message-scroller";
import { Trace } from "@repo/ui/components/trace";

import type { AgentThread } from "@repo/contract/agent/agent-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

import { acceptsSend, CopilotComposer } from "./copilot-composer";
import type { ComposerStatus } from "./copilot-composer";
import { CopilotError } from "./copilot-error";
import { CopilotMarkdown } from "./copilot-markdown";
import { PersonMessage } from "./person-message";
import { CallBlock } from "./thread-items";
import { hasText, threadPhase } from "./thread-state";
import type { Outbox, ThreadItem, ThreadPhase, ToolCall } from "./thread-state";
import { useThread } from "./use-thread";

type MessageItem = Extract<ThreadItem, { kind: "message" }>;

type Block =
  | { item: MessageItem; kind: "message" }
  | { calls: ToolCall[]; id: string; kind: "trace" };

const toBlocks = (items: readonly ThreadItem[]): Block[] => {
  const blocks: Block[] = [];
  for (const item of items) {
    const last = blocks.at(-1);
    if (item.kind === "message") {
      if (hasText(item)) {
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

/** The copilot's replies take the full width with no bubble, so markdown has room. */
const ThreadMessage = ({ item }: { item: MessageItem }) =>
  item.role === "person" ? (
    <PersonMessage>{item.text}</PersonMessage>
  ) : (
    <Message>
      <MessageContent className="leading-relaxed">
        <CopilotMarkdown streaming={item.streaming !== null}>{item.text}</CopilotMarkdown>
      </MessageContent>
    </Message>
  );

const NewThreadButton = ({ onNew }: { onNew: () => void }) => (
  <Button type="button" variant="outline" size="xs" className="w-fit" onClick={onNew}>
    <PlusIcon />
    New thread
  </Button>
);

const Notice = ({ children, onNew }: { children: ReactNode; onNew?: () => void }) => (
  <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
    <p className="flex items-start gap-2">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
      <span className="min-w-0 wrap-break-word">{children}</span>
    </p>
    {onNew ? <NewThreadButton onNew={onNew} /> : null}
  </div>
);

interface PhaseFooterProps {
  onNew: () => void;
  onRetry: () => void;
  phase: ThreadPhase;
}

const PhaseFooter = ({ onNew, onRetry, phase }: PhaseFooterProps) => {
  switch (phase.kind) {
    case "opening": {
      return <LoadingState label="Loading thread" />;
    }
    case "working": {
      if (phase.showing === "reply") {
        return null;
      }
      return (
        <LoadingState label={phase.showing === "reconnecting" ? "Reconnecting" : "Thinking"} />
      );
    }
    case "ready": {
      return null;
    }
    case "failed": {
      return <Notice>{phase.message}</Notice>;
    }
    case "lost": {
      return (
        <CopilotError message="Couldn't follow this thread." onRetry={onRetry}>
          <NewThreadButton onNew={onNew} />
        </CopilotError>
      );
    }
    case "outOfBudget": {
      return (
        <Notice onNew={onNew}>
          This thread has spent its budget, so the copilot stopped. Start a new one to keep going.
        </Notice>
      );
    }
    default: {
      throw phase satisfies never;
    }
  }
};

const composerStatus = (phase: ThreadPhase, sending: boolean, stop: () => void): ComposerStatus => {
  switch (phase.kind) {
    case "opening":
    case "ready":
    case "failed": {
      return sending ? { kind: "sending" } : { kind: "ready" };
    }
    case "working": {
      return { kind: "running", onStop: stop, sending };
    }
    case "lost": {
      return { kind: "off", reason: "This thread lost its connection." };
    }
    case "outOfBudget": {
      return { kind: "off", reason: "This thread has spent its budget." };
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
      return <PersonMessage className="opacity-60">{outbox.text}</PersonMessage>;
    }
    case "failed": {
      return (
        <>
          <PersonMessage>{outbox.text}</PersonMessage>
          <CopilotError message={outbox.message} onRetry={onResend ?? undefined} />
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

const Conversation = ({ composerRef, onNew, thread }: ThreadConversationProps) => {
  const { resend, retry, send, sending, state, stop } = useThread(thread.id);
  const { scrollToEnd } = useMessageScroller();
  const phase = threadPhase(state);
  const status = composerStatus(phase, sending, stop);
  const blocks = toBlocks(state.items);

  const sendMessage = (message: string, context: JsonObject) => {
    scrollToEnd();
    send(message, context);
  };
  const resendMessage = () => {
    scrollToEnd();
    resend();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <MessageScroller className="flex-1">
        <MessageScrollerViewport>
          <MessageScrollerContent
            aria-busy={phase.kind === "opening" || phase.kind === "working"}
            className="gap-5 px-3 py-4"
          >
            {blocks.map((block) => {
              const id = block.kind === "message" ? block.item.id : block.id;
              return (
                <MessageScrollerItem key={id} messageId={id}>
                  {block.kind === "message" ? (
                    <ThreadMessage item={block.item} />
                  ) : (
                    <Trace>
                      {block.calls.map((call) => (
                        <CallBlock key={call.id} call={call} />
                      ))}
                    </Trace>
                  )}
                </MessageScrollerItem>
              );
            })}
            <OutboxBubble
              outbox={state.outbox}
              onResend={acceptsSend(status) ? resendMessage : null}
            />
            <PhaseFooter phase={phase} onNew={onNew} onRetry={retry} />
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
      <div className="shrink-0 p-3 pt-0">
        <CopilotComposer inputRef={composerRef} onSend={sendMessage} status={status} />
      </div>
    </div>
  );
};

/** It follows a reply as it streams until the person scrolls up to read; sending follows again. */
export const ThreadConversation = (props: ThreadConversationProps) => (
  <MessageScrollerProvider autoScroll>
    <Conversation {...props} />
  </MessageScrollerProvider>
);
