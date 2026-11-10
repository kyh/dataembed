"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { HistoryIcon, PlusIcon, XIcon } from "lucide-react";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import { Message, MessageContent } from "@repo/ui/components/ai/message";
import type { PromptInputStatus } from "@repo/ui/components/ai/prompt-input";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "cn";

import type { AgentThread } from "@repo/contract/agent/agent-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { ReadFallback, useHost } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";
import { readStateOf } from "@repo/plugin-sdk/read-state";

import { CopilotComposer } from "./copilot-composer";
import { CopilotError } from "./copilot-error";
import { CopilotWelcome } from "./copilot-welcome";
import { ThreadConversation } from "./thread-conversation";
import { ThreadList } from "./thread-list";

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
  children,
  label,
  onClick,
  pressed,
  shortcut,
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

/** The welcome says in full why the copilot isn't available. */
const startStatus = (unavailable: string | null, pending: boolean): PromptInputStatus => {
  if (unavailable !== null) {
    return { kind: "off", reason: "The copilot isn't available here." };
  }
  return pending ? { kind: "sending" } : { kind: "ready" };
};

const NewConversation = ({
  composerRef,
  onStarted,
  unavailable,
}: {
  composerRef: Ref<HTMLTextAreaElement>;
  onStarted: (thread: AgentThread) => void;
  unavailable: string | null;
}) => {
  const { orpc, slug } = useHost();
  // A failure shows in the conversation, with a retry.
  const starting = useMutation(
    orpc.agent.start.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ thread }) => onStarted(thread),
    }),
  );
  const start = (message: string, context: JsonObject) => {
    starting.mutate({ context, message, workspace: slug });
  };
  const sent = starting.isPending || starting.isError ? starting.variables : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {sent === null ? (
          <CopilotWelcome unavailable={unavailable} />
        ) : (
          <div className="flex flex-col gap-5 px-3 py-4">
            <Message from="user">
              <MessageContent>{sent.message}</MessageContent>
            </Message>
            {starting.isPending ? <LoadingState label="Starting the conversation" /> : null}
            {starting.error ? (
              <CopilotError
                message={starting.error.message}
                retryLabel="Try again"
                onRetry={() => starting.mutate(sent)}
              />
            ) : null}
          </div>
        )}
      </div>
      <div className="shrink-0 p-3 pt-0">
        <CopilotComposer
          inputRef={composerRef}
          onSend={start}
          status={startStatus(unavailable, starting.isPending)}
        />
      </div>
    </div>
  );
};

export const CopilotDock = ({ context }: PanelProps<"shell.aside">) => {
  const { orpc, slug } = useHost();
  const [view, setView] = useState<"chat" | "history">("chat");
  const [activeId, setActiveId] = useState<string | null>(() => readStoredThreadId(slug));
  const [started, setStarted] = useState<AgentThread | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const threads = readStateOf(
    useQuery(orpc.agent.list.queryOptions({ input: { workspace: slug } })),
  );

  const listed = threads.kind === "ready" ? threads.data.threads : [];
  // A thread just started shows before the list refetches with it.
  const active =
    listed.find((thread) => thread.id === activeId) ?? (started?.id === activeId ? started : null);

  const openThread = (threadId: string | null) => {
    setActiveId(threadId);
    storeThreadId(slug, threadId);
    setView("chat");
  };

  const renderChat = () => {
    if (active) {
      return (
        <ThreadConversation
          key={active.id}
          composerRef={composer}
          thread={active}
          onNew={() => openThread(null)}
        />
      );
    }
    if (threads.kind !== "ready") {
      return (
        <ReadFallback
          className="p-3"
          read={threads}
          loading={<LoadingState className="m-4" label="Loading conversations" />}
        />
      );
    }
    return (
      <NewConversation
        key={activeId}
        composerRef={composer}
        unavailable={threads.data.unavailable}
        onStarted={(thread) => {
          setStarted(thread);
          openThread(thread.id);
        }}
      />
    );
  };

  // Back from the list, typing goes to the chat again: a hidden composer keeps no focus, and the
  // chat stays mounted, so its autoFocus doesn't run.
  useEffect(() => {
    if (view === "chat") {
      composer.current?.focus();
    }
  }, [view]);

  // The list only hides the chat: unmounting it would drop its stream, scroll and a reply on its
  // way, and read the whole history again on return.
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
        <HeaderButton label="New conversation" onClick={() => openThread(null)}>
          <PlusIcon />
        </HeaderButton>
        <HeaderButton label="Close copilot" shortcut="⌘J" onClick={() => context.close()}>
          <XIcon />
        </HeaderButton>
      </header>
      <div className={cn("min-h-0 flex-1 overflow-y-auto", view === "chat" && "hidden")}>
        <ThreadList
          threads={threads}
          activeId={activeId}
          onOpen={(thread) => openThread(thread.id)}
          onDeleted={(threadId) => {
            if (threadId === activeId) {
              openThread(null);
            }
          }}
        />
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col", view === "history" && "hidden")}>
        {renderChat()}
      </div>
    </div>
  );
};
