"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { openConversationInputs, useEveAgent } from "eve/react";
import type { ConversationState, EveMessage, UseEveAgentHelpers } from "eve/react";
import { ArrowRightIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import { Message, MessageContent } from "@repo/ui/components/ai/message";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import type { AgentThread, AiProvider } from "@repo/contract/ai/ai-schema";
import { usePageContext } from "@/components/app/page-context";
import { useIsWorkspaceAdminOnceKnown } from "@/hooks/use-is-workspace-admin";
import { ASK_ADMIN_FOR_AI_CREDENTIALS } from "@/lib/ai-setup-copy";
import { errorToShow, showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

import { CopilotComposer } from "./copilot-composer";
import { useWorkspaceChangeFromCopilot } from "./copilot-workspace-change";
import { AssistantMessage, UserMessage, userMessageText } from "./message-parts";
import type { ApprovalHandlers } from "./message-parts";
import type { ThreadTokens } from "./thread-tokens";
import { toTurnContext } from "./turn-context";
import { describeFailure, latestFailure } from "./turn-failure";
import type { FailureNotice } from "./turn-failure";
import { useStickToBottom } from "./use-stick-to-bottom";

type EveAgent = UseEveAgentHelpers<ConversationState>;

/** The label each tool call got from the server (`actions.requested` presentation), by call id. */
const useServerLabels = (events: EveAgent["events"]) =>
  useMemo(() => {
    const labels = new Map<string, string>();
    for (const event of events) {
      if (event.type === "actions.requested") {
        for (const [callId, presentation] of Object.entries(event.data.presentation ?? {})) {
          if (presentation.label) {
            labels.set(callId, presentation.label);
          }
        }
      }
    }
    return labels;
  }, [events]);

/** Whether the reply is visibly moving (text streaming, or a tool call still being written). */
const isVisiblyWorking = (message: EveMessage | undefined) => {
  const last = message?.role === "assistant" ? message.parts.at(-1) : undefined;
  if (!last) {
    return false;
  }
  if (last.type === "text" || last.type === "reasoning") {
    return last.state === "streaming";
  }
  return last.type === "dynamic-tool" && last.state.startsWith("input");
};

/** Approve/deny buttons for the conversation's pending approvals, with per-request progress. */
const useApprovals = (agent: EveAgent): ApprovalHandlers => {
  const [responding, setResponding] = useState<ReadonlyMap<string, "approve" | "deny">>(
    () => new Map(),
  );
  const onRespond = async (requestId: string, optionId: string) => {
    setResponding((previous) =>
      new Map(previous).set(requestId, optionId === "approve" ? "approve" : "deny"),
    );
    try {
      await agent.respond([{ optionId, requestId }]);
    } catch (error) {
      // Nothing for a stale-workspace refusal (its token): the stale-tab toast covers it.
      const reason = error instanceof Error ? errorToShow(error) : "";
      if (reason !== null) {
        toast.error(`Couldn't send your answer${reason === "" ? "." : `: ${reason}`}`);
      }
    }
    setResponding((previous) => {
      const next = new Map(previous);
      next.delete(requestId);
      return next;
    });
  };
  return {
    disabled: agent.status === "resuming",
    onRespond: (requestId, optionId) => {
      void onRespond(requestId, optionId);
    },
    responding,
  };
};

const ConversationError = ({
  notice,
  onRetry,
  retryLabel,
}: {
  notice: FailureNotice;
  onRetry: () => void;
  retryLabel: string;
}) => {
  // Credentials are fixed in the AI settings, by an admin: members are asked to go to one.
  const admin = useIsWorkspaceAdminOnceKnown();
  const toSettings = notice.linkToSettings && admin;
  const message = notice.linkToSettings && !admin ? ASK_ADMIN_FOR_AI_CREDENTIALS : notice.message;
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
    >
      <p className="flex items-start gap-2 text-destructive">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 wrap-break-word">{message}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {toSettings ? (
          <Button size="xs" render={<Link href="/settings/ai" />} nativeButton={false}>
            Open AI settings
            <ArrowRightIcon />
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="xs" onClick={onRetry}>
          <RotateCcwIcon />
          {retryLabel}
        </Button>
      </div>
    </div>
  );
};

/** What went wrong, from the stream's failure event when it has one (it carries the details). */
const failureNotice = (
  agent: EveAgent,
  provider: AiProvider | null,
  fallback: string,
): FailureNotice => {
  const failure = latestFailure(agent.events);
  if (failure) {
    return describeFailure(failure, provider);
  }
  return { linkToSettings: false, message: agent.error?.message ?? fallback };
};

/** The tail of the conversation: a loader while the copilot works, or what went wrong. */
const ConversationStatus = ({
  agent,
  onResend,
  onStartOver,
  provider,
}: {
  agent: EveAgent;
  /** The workspace's model provider, to word model failures (null until known). */
  provider: AiProvider | null;
  /** Sends the person's last message again, when the turn it started failed. */
  onResend: (() => void) | null;
  /** The session ended for good: carry on in a new conversation. */
  onStartOver: (() => void) | null;
}) => {
  const { messages } = agent.data;
  if (agent.status === "resuming" && messages.length === 0) {
    return <LoadingState label="Loading conversation" />;
  }
  if (onStartOver) {
    return (
      <ConversationError
        notice={failureNotice(agent, provider, "This conversation has ended.")}
        retryLabel="Start over in a new conversation"
        onRetry={onStartOver}
      />
    );
  }
  if (agent.status === "error") {
    const resume = async () => {
      try {
        await agent.resume();
      } catch {
        // The failure lands in `agent.error` and renders here again.
      }
    };
    return (
      <ConversationError
        notice={failureNotice(agent, provider, "The copilot stopped unexpectedly.")}
        retryLabel={onResend ? "Try again" : "Reconnect"}
        onRetry={
          onResend ??
          (() => {
            void resume();
          })
        }
      />
    );
  }
  const busy = agent.status === "submitted" || agent.status === "streaming";
  const waitingForPerson = openConversationInputs(agent.data).length > 0;
  if (busy && !waitingForPerson && !isVisiblyWorking(messages.at(-1))) {
    return <LoadingState label="Thinking" />;
  }
  return null;
};

/** Whether the session reached a terminal end (failed or completed): it takes no more turns. */
const hasSessionEnded = (events: EveAgent["events"]) =>
  events.some((event) => event.type === "session.failed" || event.type === "session.completed");

interface ThreadConversationProps {
  /** The workspace's model provider (null until the AI settings load). */
  aiProvider: AiProvider | null;
  /** The message that started the thread, shown until the session's stream replays it. */
  firstMessage: string | null;
  /** Starts a new conversation with `message` (this one's session ended). */
  onStartOver: (message: string) => void;
  thread: AgentThread & { eveSessionId: string };
  tokens: ThreadTokens;
}

/**
 * One copilot thread: its eve session's conversation, replayed and followed live, with the
 * composer for follow-ups. Each message carries the current page as turn context. Remount (key
 * by thread id) to switch threads — the eve hook binds to one session for its lifetime.
 */
export const ThreadConversation = ({
  aiProvider,
  firstMessage,
  onStartOver,
  thread,
  tokens,
}: ThreadConversationProps) => {
  const pageContext = usePageContext();
  const queryClient = useQueryClient();
  const agent = useEveAgent({
    auth: { bearer: () => tokens.get(thread.id) },
    initialSession: { sessionId: thread.eveSessionId, streamIndex: 0 },
    resume: true,
  });
  const { contentRef, scrollRef, scrollToBottom } = useStickToBottom();
  const serverLabels = useServerLabels(agent.events);
  const approvals = useApprovals(agent);

  const { messages } = agent.data;
  useWorkspaceChangeFromCopilot(messages, agent.status === "resuming");
  const busy = agent.status === "submitted" || agent.status === "streaming";
  const lastUser = messages.findLast((message) => message.role === "user");
  const lastUserText = lastUser ? userMessageText(lastUser) : (firstMessage ?? "");
  const lastTurn = Object.values(agent.data.turns).at(-1);
  const ended = hasSessionEnded(agent.events);

  const send = async (message: string) => {
    scrollToBottom();
    const clientContext = toTurnContext(pageContext, window.location.pathname);
    try {
      await agent.send(message, busy ? { clientContext, turnPolicy: "steer" } : { clientContext });
    } catch {
      // The hook records the failure in `agent.error`, which renders inline.
      return;
    }
    // A follow-up moves the thread to the top of the list (the server bumps its updatedAt).
    await queryClient.invalidateQueries({ queryKey: orpc.agent.listThreads.key() });
  };

  const stop = async () => {
    try {
      await agent.cancel();
    } catch (error) {
      showError(error instanceof Error ? error : "Couldn't stop the copilot.");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div ref={contentRef} className="flex flex-col gap-5 px-3 py-4">
          {firstMessage !== null && !lastUser ? (
            <Message from="user">
              <MessageContent>{firstMessage}</MessageContent>
            </Message>
          ) : null}
          {messages.map((message) =>
            message.role === "user" ? (
              <UserMessage key={message.id} message={message} />
            ) : (
              <AssistantMessage
                key={message.id}
                message={message}
                approvals={approvals}
                serverLabels={serverLabels}
              />
            ),
          )}
          <ConversationStatus
            agent={agent}
            provider={aiProvider}
            onStartOver={
              ended && lastUserText
                ? () => {
                    onStartOver(lastUserText);
                  }
                : null
            }
            onResend={
              lastTurn?.status === "failed" && lastUserText
                ? () => {
                    void send(lastUserText);
                  }
                : null
            }
          />
        </div>
      </div>
      <div className="shrink-0 p-3 pt-0">
        <CopilotComposer
          onSend={(message) => {
            void send(message);
          }}
          onStop={() => {
            void stop();
          }}
          running={busy}
          disabled={ended}
          placeholder={ended ? "This conversation has ended" : undefined}
          submitDisabled={agent.status === "resuming"}
        />
      </div>
    </div>
  );
};
