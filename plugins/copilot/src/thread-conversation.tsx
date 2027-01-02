"use client";

import { isRetryable } from "@repo/contract/failure";
import type { Thread } from "@repo/contract/thread/thread-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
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
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { ConversationArea } from "./conversation-area.tsx";
import { acceptsSend, CopilotComposer } from "./copilot-composer.tsx";
import type { BarSizeProps, ComposerStatus } from "./copilot-composer.tsx";
import { CopilotError } from "./copilot-error.tsx";
import { CopilotMarkdown } from "./copilot-markdown.tsx";
import { PersonMessage } from "./person-message.tsx";
import { CallBlock } from "./thread-items.tsx";
import { hasText, threadPhase } from "./thread-state.ts";
import type { Outgoing, SentMessage, ThreadItem, ThreadPhase, ToolCall } from "./thread-state.ts";
import { useThread } from "./use-thread.ts";

type MessageItem = Extract<ThreadItem, { kind: "message" }>;

type Block =
  | { item: MessageItem; kind: "message" }
  | { calls: ToolCall[]; id: string; kind: "trace" };

const toBlocks = (items: readonly ThreadItem[]) => {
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

const ThreadMessage = ({ item }: { item: MessageItem }) =>
  item.role === "user" ? (
    <PersonMessage>{item.text}</PersonMessage>
  ) : (
    <Message>
      <MessageContent className="leading-relaxed">
        <CopilotMarkdown streaming={item.streaming}>{item.text}</CopilotMarkdown>
      </MessageContent>
    </Message>
  );

const NewThreadButton = ({ onNew }: { onNew: () => void }) => (
  <Button type="button" variant="secondary" size="xs" className="w-fit" onClick={onNew}>
    <PlusIcon />
    New thread
  </Button>
);

const Notice = ({ children, onNew }: { children: ReactNode; onNew?: () => void }) => (
  <div className="flex flex-col gap-2 raised p-3 text-sm">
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

    case "working":
    case "stopping": {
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

    case "ended": {
      return (
        <CopilotError
          message={phase.failure.message}
          onRetry={isRetryable(phase.failure) ? onRetry : undefined}
        >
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
      const exhaustive: never = phase;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const composerStatus = (phase: ThreadPhase, sending: boolean, stop: () => void) => {
  switch (phase.kind) {
    case "opening":
    case "ready":
    case "failed": {
      return (sending ? { kind: "sending" } : { kind: "ready" }) satisfies ComposerStatus;
    }

    case "working":
    case "stopping": {
      return {
        kind: "running",
        onStop: stop,
        sending,
        stopping: phase.kind === "stopping",
      } satisfies ComposerStatus;
    }

    case "ended": {
      return {
        kind: "off",
        reason: isRetryable(phase.failure)
          ? "This thread lost its connection."
          : "This thread isn't available.",
      } satisfies ComposerStatus;
    }

    case "outOfBudget": {
      return { kind: "off", reason: "This thread has spent its budget." } satisfies ComposerStatus;
    }

    default: {
      const exhaustive: never = phase;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const OutgoingBubble = ({
  onResend,
  outgoing,
}: {
  onResend: (() => void) | null;
  outgoing: Outgoing;
}) => {
  switch (outgoing.kind) {
    case "sending": {
      return <PersonMessage className="opacity-60">{outgoing.text}</PersonMessage>;
    }

    case "accepted": {
      return <PersonMessage>{outgoing.text}</PersonMessage>;
    }

    case "failed": {
      return (
        <>
          <PersonMessage>{outgoing.text}</PersonMessage>
          <CopilotError message={outgoing.message} onRetry={onResend ?? undefined} />
        </>
      );
    }

    default: {
      const exhaustive: never = outgoing;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

interface ThreadConversationProps extends BarSizeProps {
  composerRef: Ref<HTMLTextAreaElement>;
  /** The message the thread was just started with, or null for one opened later. */
  first: SentMessage | null;
  list: ReactNode;
  onNew: () => void;
  /** The person sent a message here, a new one or a failed one again. */
  onSend: () => void;
  thread: Thread;
}

const Conversation = ({
  composerRef,
  first,
  list,
  menu,
  onNew,
  onSend,
  onSizeChange,
  size,
  thread,
}: ThreadConversationProps) => {
  const { resend, retry, send, sending, state, stop } = useThread(
    thread.id,
    first,
    size !== "folded",
  );

  const { scrollToEnd } = useMessageScroller();
  const phase = threadPhase(state, thread.spent);
  const status = composerStatus(phase, sending, stop);
  const blocks = toBlocks(state.items);

  const sendMessage = (message: string, context: JsonObject) => {
    scrollToEnd();
    send(message, context);
    onSizeChange(size === "folded" ? "peek" : size);
    onSend();
  };

  const resendMessage = (failed: Extract<Outgoing, { kind: "failed" }>) => {
    scrollToEnd();
    resend(failed);
    onSend();
  };

  return (
    <div className="flex min-h-0 flex-col">
      <ConversationArea list={list} size={size}>
        <MessageScroller className="flex-1">
          <MessageScrollerViewport>
            <MessageScrollerContent
              aria-busy={
                phase.kind === "opening" || phase.kind === "working" || phase.kind === "stopping"
              }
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
              {state.outbox.map((outgoing) => (
                <OutgoingBubble
                  key={outgoing.key}
                  outgoing={outgoing}
                  onResend={
                    outgoing.kind === "failed" && acceptsSend(status)
                      ? () => {
                          resendMessage(outgoing);
                        }
                      : null
                  }
                />
              ))}
              <PhaseFooter phase={phase} onNew={onNew} onRetry={retry} />
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </ConversationArea>
      <CopilotComposer
        inputRef={composerRef}
        menu={menu}
        size={size}
        status={status}
        onSend={sendMessage}
        onSizeChange={onSizeChange}
        thread={{ onNew, title: thread.title }}
      />
    </div>
  );
};

/** It follows a reply as it streams until the person scrolls up to read; sending follows again. */
export const ThreadConversation = (props: ThreadConversationProps) => (
  <MessageScrollerProvider autoScroll>
    <Conversation {...props} />
  </MessageScrollerProvider>
);
