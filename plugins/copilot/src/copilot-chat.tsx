"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { HistoryIcon, PlusIcon, XIcon } from "lucide-react";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import { Message, MessageContent } from "@repo/ui/components/ai/message";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { AgentThread } from "@repo/contract/ai/ai-schema";
import type { PluginHost } from "@repo/plugin-sdk/app";
import { useHost, usePageContext } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";
import { z } from "zod";

import { CopilotComposer } from "./copilot-composer";
import { CopilotError } from "./copilot-error";
import { AiSetupNotice, CopilotWelcome } from "./copilot-welcome";
import { ThreadConversation } from "./thread-conversation";
import { ThreadList } from "./thread-list";
import { createThreadTokens } from "./thread-tokens";
import type { ThreadTokens } from "./thread-tokens";
import { toTurnContext } from "./turn-context";
import { useCopilotOutage } from "./use-copilot-outage";

/** A token cache per workspace for the page's life: threads keep their tokens across panel opens. */
const tokenCaches = new Map<string, ThreadTokens>();

/**
 * The token cache of the host's workspace's threads, whose tokens are signed in it. A token is
 * read with a raw call, never a query, so the credential stays out of the query cache: this is
 * the one place that keeps it.
 */
const threadTokensOf = (host: PluginHost) => {
  let tokens = tokenCaches.get(host.slug);
  if (tokens === undefined) {
    tokens = createThreadTokens((threadId) =>
      host.orpc.agent.token.call({ threadId }, { context: { workspace: host.slug } }),
    );
    tokenCaches.set(host.slug, tokens);
  }
  return tokens;
};

/** Where the conversation last open in `workspace` is remembered: each has its own threads. */
const threadKeyOf = (workspace: string) => `dataembed:copilot-thread:${workspace}`;

const readStoredThreadId = (workspace: string) => {
  try {
    return window.localStorage.getItem(threadKeyOf(workspace));
  } catch {
    return null;
  }
};

const storeThreadId = (workspace: string, threadId: string | null) => {
  try {
    if (threadId) {
      window.localStorage.setItem(threadKeyOf(workspace), threadId);
    } else {
      window.localStorage.removeItem(threadKeyOf(workspace));
    }
  } catch {
    // Without storage the panel just opens on a new conversation next time.
  }
};

const HeaderButton = ({
  label,
  onClick,
  pressed,
  shortcut,
  children,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  pressed?: boolean;
  shortcut?: string;
}) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-pressed={pressed}
          className="aria-pressed:bg-muted"
          onClick={onClick}
        />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent side="bottom">
      {label}
      {shortcut ? <Kbd>{shortcut}</Kbd> : null}
    </TooltipContent>
  </Tooltip>
);

/** The refusal of a thread's start while AI isn't configured: an `ORPCError`, read by its code. */
const aiNotConfigured = z.object({ code: z.literal("PRECONDITION_FAILED") });

/** Why a thread didn't start: AI isn't configured (PRECONDITION_FAILED), or a retry. */
const StartFailure = ({ error, onRetry }: { error: Error; onRetry: () => void }) =>
  aiNotConfigured.safeParse(error).success ? (
    <AiSetupNotice message={error.message} />
  ) : (
    <CopilotError message={error.message} retryLabel="Try again" onRetry={onRetry} />
  );

/**
 * Starting a thread: the first message creates the thread and its eve session together. Lives
 * above the conversation views so a conversation that ended can start over from its last message.
 */
const useStartThread = (
  threadTokens: ThreadTokens,
  onStarted: (thread: AgentThread, firstMessage: string) => void,
) => {
  const pageContext = usePageContext();
  const { orpc } = useHost();
  // A failure shows in the conversation (`StartFailure`), with a retry.
  const mutation = useMutation(
    orpc.agent.startThread.mutationOptions({
      meta: { errorToast: false },
      onSuccess: (token, variables) => {
        threadTokens.seed(token);
        onStarted(token.thread, variables.message);
      },
    }),
  );
  const start = (message: string) => {
    mutation.mutate({
      clientContext: toTurnContext(pageContext, window.location.pathname),
      message,
    });
  };
  return { mutation, start };
};

type StartThread = ReturnType<typeof useStartThread>;

/** A conversation that has no thread yet: suggestions, then the first message starting one. */
const NewConversation = ({
  aiReady,
  aiStatusMessage,
  starter,
}: {
  aiReady: boolean;
  aiStatusMessage: string | null;
  starter: StartThread;
}) => {
  const { mutation, start } = starter;
  const outage = useCopilotOutage();
  const sentMessage = mutation.variables?.message ?? null;
  const showConversation = (mutation.isPending || mutation.isError) && sentMessage !== null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {showConversation ? (
          <div className="flex flex-col gap-5 px-3 py-4">
            <Message from="user">
              <MessageContent>{sentMessage}</MessageContent>
            </Message>
            {mutation.isPending ? <LoadingState label="Starting the conversation" /> : null}
            {mutation.error ? (
              <StartFailure error={mutation.error} onRetry={() => start(sentMessage)} />
            ) : null}
          </div>
        ) : (
          <CopilotWelcome
            aiReady={aiReady}
            aiStatusMessage={aiStatusMessage}
            onPick={start}
            outage={outage}
          />
        )}
      </div>
      <div className="shrink-0 p-3 pt-0">
        <CopilotComposer
          onSend={start}
          disabled={!aiReady}
          placeholder={aiReady ? undefined : "Set up AI to start chatting"}
          submitDisabled={mutation.isPending}
        />
      </div>
    </div>
  );
};

/** A thread whose eve session never got bound (its start failed half-way): it can't continue. */
const UnusableThread = ({ onNew }: { onNew: () => void }) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
    This conversation can&apos;t be continued.
    <Button size="sm" variant="outline" onClick={onNew}>
      <PlusIcon />
      New conversation
    </Button>
  </div>
);

/**
 * The copilot's dock, the side panel's section: a header (history, new conversation, close), then
 * the thread list, the open conversation, or a new one. Closing it closes the side panel (its
 * slot's context).
 */
export const CopilotDock = ({ context }: PanelProps<"shell.aside">) => {
  const host = useHost();
  const { orpc, slug: workspace } = host;
  const threadTokens = threadTokensOf(host);
  const [view, setView] = useState<"chat" | "history">("chat");
  const [activeId, setActiveId] = useState<string | null>(() => readStoredThreadId(workspace));
  const [started, setStarted] = useState<{ message: string; thread: AgentThread } | null>(null);

  const threads = useQuery(orpc.agent.listThreads.queryOptions({ input: {} }));
  const ai = useQuery(orpc.ai.getSettings.queryOptions({ input: {} }));
  // Unknown until the settings load: never treat "not loaded" or "failed to load" as ready.
  const aiChecking = ai.isPending;
  const aiReady = ai.data?.settings.ready === true;
  const aiStatusMessage =
    ai.data?.settings.statusMessage ??
    (ai.isError ? "Couldn't check the AI settings. Reload to try again." : null);

  const listed = threads.data?.threads ?? [];
  const startedThread = started?.thread.id === activeId ? started.thread : null;
  const active = listed.find((thread) => thread.id === activeId) ?? startedThread;
  const resolving = activeId !== null && active === null && threads.isPending;

  const openThread = (threadId: string | null) => {
    setActiveId(threadId);
    storeThreadId(workspace, threadId);
    setView("chat");
  };

  const starter = useStartThread(threadTokens, (thread, message) => {
    setStarted({ message, thread });
    openThread(thread.id);
  });

  const newConversation = () => {
    starter.mutation.reset();
    openThread(null);
  };

  const renderChat = () => {
    if (resolving) {
      return <LoadingState className="m-4" label="Loading conversation" />;
    }
    if (!active) {
      if (aiChecking) {
        return <LoadingState className="m-4" label="Checking AI setup" />;
      }
      return (
        <NewConversation aiReady={aiReady} aiStatusMessage={aiStatusMessage} starter={starter} />
      );
    }
    const { eveSessionId } = active;
    if (!eveSessionId) {
      return <UnusableThread onNew={newConversation} />;
    }
    return (
      <>
        {aiReady || aiChecking ? null : (
          <div className="shrink-0 p-3 pb-0">
            <AiSetupNotice message={aiStatusMessage} />
          </div>
        )}
        <ThreadConversation
          key={active.id}
          aiProvider={ai.data?.settings.provider ?? null}
          thread={{ ...active, eveSessionId }}
          firstMessage={startedThread ? (started?.message ?? null) : null}
          tokens={threadTokens}
          onStartOver={(message) => {
            openThread(null);
            starter.start(message);
          }}
        />
      </>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
        <HeaderButton
          label="Conversations"
          pressed={view === "history"}
          onClick={() => setView(view === "history" ? "chat" : "history")}
        >
          <HistoryIcon />
        </HeaderButton>
        <h2 className="min-w-0 flex-1 truncate px-1 text-sm font-medium">
          {view === "history" ? "Conversations" : (active?.title ?? "Copilot")}
        </h2>
        <HeaderButton label="New conversation" onClick={newConversation}>
          <PlusIcon />
        </HeaderButton>
        <HeaderButton label="Close copilot" shortcut="⌘J" onClick={() => context.close()}>
          <XIcon />
        </HeaderButton>
      </header>
      {view === "history" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ThreadList
            threads={listed}
            activeId={activeId}
            isPending={threads.isPending}
            loadError={threads.error}
            onOpen={(thread) => openThread(thread.id)}
            onDeleted={(threadId) => {
              threadTokens.forget(threadId);
              if (threadId === activeId) {
                openThread(null);
              }
            }}
          />
        </div>
      ) : (
        renderChat()
      )}
    </div>
  );
};
