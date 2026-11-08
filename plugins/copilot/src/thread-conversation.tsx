"use client";

import type { ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import { Message, MessageContent } from "@repo/ui/components/ai/message";
import { Trace } from "@repo/ui/components/ai/trace";
import { Button } from "@repo/ui/components/button";

import type { AgentThread } from "@repo/contract/agent/agent-schema";
import { useHost, usePageContext } from "@repo/plugin-sdk/app";

import { CopilotComposer } from "./copilot-composer";
import { CopilotError } from "./copilot-error";
import { CopilotMarkdown } from "./copilot-markdown";
import { HeldChange, ToolConfirmation, ToolRow } from "./thread-items";
import type { ThreadItem, ThreadState, ToolCall } from "./thread-state";
import { toTurnContext } from "./turn-context";
import { useStickToBottom } from "./use-stick-to-bottom";
import { useThreadEvents } from "./use-thread-events";

type Block =
  | { item: Extract<ThreadItem, { kind: "message" }>; kind: "message" }
  | { calls: ToolCall[]; id: string; kind: "trace" };

/** Runs of tool calls become one trace; messages stand on their own. */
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

/** A call in the trace; one that waits for the person is its card instead, or above it. */
const CallBlock = ({ call, thread }: { call: ToolCall; thread: string }) => {
  if (call.state === "awaitingConfirmation") {
    return <ToolConfirmation call={call} thread={thread} />;
  }
  return (
    <>
      <ToolRow call={call} />
      {call.approvalId !== null && call.state === "awaitingApproval" ? (
        <HeldChange approvalId={call.approvalId} call={call} />
      ) : null}
    </>
  );
};

/** A notice under the conversation: why it stopped, and what the person can do about it. */
const Notice = ({ children, onNew }: { children: ReactNode; onNew?: () => void }) => (
  <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
    <p className="flex items-start gap-2">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
      <span className="min-w-0 wrap-break-word">{children}</span>
    </p>
    {onNew ? (
      <Button type="button" variant="outline" size="xs" className="w-fit" onClick={onNew}>
        <PlusIcon />
        New conversation
      </Button>
    ) : null}
  </div>
);

/** Why the conversation can't go on, or the last failure; null while it can. */
const StopNotice = ({ onNew, state }: { onNew: () => void; state: ThreadState }) => {
  if (state.status === "ended") {
    return <Notice onNew={onNew}>This conversation has ended.</Notice>;
  }
  if (state.status === "idle" && state.stopReason === "budgetReached") {
    return (
      <Notice onNew={onNew}>
        This conversation has spent its budget, so the copilot stopped. Start a new one to keep
        going.
      </Notice>
    );
  }
  if (state.error !== null) {
    return <Notice>{state.error}</Notice>;
  }
  return null;
};

const lastIsStreaming = (items: readonly ThreadItem[]) => {
  const last = items.at(-1);
  return last?.kind === "message" && last.streaming !== null;
};

interface ThreadConversationProps {
  onNew: () => void;
  thread: AgentThread;
}

/**
 * One thread, as its events stream from the relay: messages, the steps the copilot took, what
 * waits for the person, and the composer that steers or stops it.
 */
export const ThreadConversation = ({ onNew, thread }: ThreadConversationProps) => {
  const { orpc, slug } = useHost();
  const pageContext = usePageContext();
  const { connection, retry, state } = useThreadEvents(thread.id);
  const { contentRef, scrollRef, scrollToBottom } = useStickToBottom();
  const send = useMutation(orpc.agent.sendMessage.mutationOptions());
  const interrupt = useMutation(orpc.agent.interrupt.mutationOptions());

  const running = state.status === "running";
  const waitsForPerson = state.items.some(
    (item) => item.kind === "tool" && item.call.state === "awaitingConfirmation",
  );
  const stopped =
    state.status === "ended" || (state.status === "idle" && state.stopReason === "budgetReached");
  const blocks = toBlocks(state.items);

  const sendMessage = (message: string) => {
    scrollToBottom();
    send.mutate({
      context: toTurnContext(pageContext, window.location.pathname),
      message,
      thread: thread.id,
      workspace: slug,
    });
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
                  <CallBlock key={call.id} call={call} thread={thread.id} />
                ))}
              </Trace>
            ),
          )}
          {send.isPending ? (
            <Message from="user" className="opacity-60">
              <MessageContent>{send.variables.message}</MessageContent>
            </Message>
          ) : null}
          {connection === "loading" && blocks.length === 0 ? (
            <LoadingState label="Loading conversation" />
          ) : null}
          {running && !lastIsStreaming(state.items) ? <LoadingState label="Thinking" /> : null}
          {connection === "failed" ? (
            <CopilotError
              message="Couldn't follow this conversation."
              retryLabel="Try again"
              onRetry={retry}
            />
          ) : null}
          <StopNotice state={state} onNew={onNew} />
        </div>
      </div>
      <div className="shrink-0 p-3 pt-0">
        <CopilotComposer
          onSend={sendMessage}
          onStop={() => interrupt.mutate({ thread: thread.id, workspace: slug })}
          running={running}
          disabled={stopped}
          submitDisabled={send.isPending || waitsForPerson}
          placeholder={waitsForPerson ? "Allow or deny the step above first" : undefined}
        />
      </div>
    </div>
  );
};
