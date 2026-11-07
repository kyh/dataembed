"use client";

import { useCallback, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Client } from "eve/client";
import type { ClientSession } from "eve/client";
import { openConversationInputs, useEveAgent } from "eve/react";
import type { ConversationState, EveMessage, UseEveAgentHelpers } from "eve/react";
import { ArrowRightIcon } from "lucide-react";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import { Message, MessageContent } from "@repo/ui/components/ai/message";
import { buttonVariants } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import type { AgentThread, AiProvider } from "@repo/contract/ai/ai-schema";
import { ASK_ADMIN_FOR_AI_CREDENTIALS } from "@repo/contract/ai/ai-setup-copy";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { Link, useHost, useMayCallOnceKnown, usePageContext } from "@repo/plugin-sdk/app";

import { CopilotComposer } from "./copilot-composer";
import { CopilotError } from "./copilot-error";
import { useCopilotWrites } from "./copilot-writes";
import {
  AssistantMessage,
  SessionLimitApproval,
  UserMessage,
  userMessageText,
} from "./message-parts";
import type { ApprovalHandlers } from "./message-parts";
import { deliverAnswer, heldAtLimit } from "./session-limit";
import type { ThreadTokens } from "./thread-tokens";
import { toTurnContext } from "./turn-context";
import {
  approvalFailureMessage,
  describeFailure,
  isServerFailure,
  isUndelivered,
  latestFailure,
  requestFailureMessage,
} from "./turn-failure";
import type { FailureNotice } from "./turn-failure";
import { useCopilotOutage } from "./use-copilot-outage";
import type { CopilotOutage } from "./use-copilot-outage";
import { useStickToBottom } from "./use-stick-to-bottom";

type EveAgent = UseEveAgentHelpers<ConversationState>;

/** What the tail of a conversation reads of its agent. */
type ConversationAgent = Pick<EveAgent, "data" | "error" | "events" | "resume" | "status">;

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

/**
 * Approve/deny buttons for the conversation's pending approvals, with per-request progress. The
 * same object from render to render until one of its parts changes, so the memoized messages
 * don't re-render with every streamed chunk.
 */
const useApprovals = (agent: EveAgent, session: ClientSession): ApprovalHandlers => {
  const { respond } = agent;
  const { inputs } = agent.data;
  const [responding, setResponding] = useState<ReadonlyMap<string, "approve" | "deny">>(
    () => new Map(),
  );
  const onRespond = useCallback(
    (requestId: string, optionId: string, answer: "approve" | "deny") => {
      const deliver = async () => {
        setResponding((previous) => new Map(previous).set(requestId, answer));
        try {
          await deliverAnswer([{ optionId, requestId }], inputs[requestId]?.status, {
            respond,
            session,
          });
        } catch (error) {
          toast.error(approvalFailureMessage(error instanceof Error ? error : undefined));
        }
        setResponding((previous) => {
          const next = new Map(previous);
          next.delete(requestId);
          return next;
        });
      };
      void deliver();
    },
    [inputs, respond, session],
  );
  const disabled = agent.status === "resuming";
  return useMemo(() => ({ disabled, onRespond, responding }), [disabled, onRespond, responding]);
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
  const mayChangeAi = useMayCallOnceKnown(["ai", "updateSettings"]);
  const { slug: workspace } = useHost();
  const toSettings = notice.linkToSettings && mayChangeAi;
  const message =
    notice.linkToSettings && !mayChangeAi ? ASK_ADMIN_FOR_AI_CREDENTIALS : notice.message;
  return (
    <CopilotError message={message} retryLabel={retryLabel} onRetry={onRetry}>
      {toSettings ? (
        <Link href={settingsHref(workspace, "ai")} className={buttonVariants({ size: "xs" })}>
          Open AI settings
          <ArrowRightIcon />
        </Link>
      ) : null}
    </CopilotError>
  );
};

/**
 * What went wrong: eve not answering, else the stream's failure event when it has one (it carries
 * the details).
 */
const failureNotice = (
  agent: ConversationAgent,
  provider: AiProvider | null,
  fallback: string,
): FailureNotice => {
  const failure = isServerFailure(agent.error) ? null : latestFailure(agent.events);
  if (failure) {
    return describeFailure(failure, provider);
  }
  return {
    linkToSettings: false,
    message: agent.error ? requestFailureMessage(agent.error) : fallback,
  };
};

/** The tail of the conversation: a loader while the copilot works, or what went wrong. */
export const ConversationStatus = ({
  agent,
  onResend,
  onStartOver,
  outage,
  provider,
}: {
  agent: ConversationAgent;
  /** The workspace's model provider, to word model failures (null until known). */
  provider: AiProvider | null;
  /** Sends the person's last message again, when it wasn't delivered or its turn failed. */
  onResend: (() => void) | null;
  /** The session ended for good: carry on in a new conversation. */
  onStartOver: (() => void) | null;
  outage: CopilotOutage;
}) => {
  const { messages } = agent.data;
  if (agent.status === "resuming") {
    if (outage.message !== null) {
      return (
        <CopilotError
          message={outage.message}
          retryLabel="Try again"
          onRetry={() => outage.recheck()}
        />
      );
    }
    if (messages.length === 0) {
      return <LoadingState label="Loading conversation" />;
    }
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
        retryLabel={onResend || isServerFailure(agent.error) ? "Try again" : "Reconnect"}
        onRetry={
          onResend ??
          (() => {
            outage.recheck();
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
  const { orpc, showError } = useHost();
  const session = useMemo(
    () =>
      new Client({ auth: { bearer: () => tokens.get(thread.id) }, host: "" }).sessions.attach(
        thread.eveSessionId,
      ),
    [thread.eveSessionId, thread.id, tokens],
  );
  const agent = useEveAgent({ resume: true, session });
  const { contentRef, scrollRef, scrollToBottom } = useStickToBottom();
  const approvals = useApprovals(agent, session);
  const outage = useCopilotOutage();

  const { messages } = agent.data;
  useCopilotWrites(thread.id, messages, agent.status === "resuming");
  const busy = agent.status === "submitted" || agent.status === "streaming";
  const lastUser = messages.findLast((message) => message.role === "user");
  const lastUserText = lastUser ? userMessageText(lastUser) : (firstMessage ?? "");
  const lastTurn = Object.values(agent.data.turns).at(-1);
  const ended = hasSessionEnded(agent.events);
  const limit = heldAtLimit(agent.events);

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
      showError(
        error instanceof Error ? requestFailureMessage(error) : "Couldn't stop the copilot.",
      );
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
              <AssistantMessage key={message.id} message={message} approvals={approvals} />
            ),
          )}
          {limit ? <SessionLimitApproval approvals={approvals} limit={limit} /> : null}
          <ConversationStatus
            agent={agent}
            outage={outage}
            provider={aiProvider}
            onStartOver={
              ended && lastUserText
                ? () => {
                    onStartOver(lastUserText);
                  }
                : null
            }
            onResend={
              isUndelivered(lastUser, lastTurn) && lastUserText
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
