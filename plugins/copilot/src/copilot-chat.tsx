"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { HistoryIcon, PlusIcon, XIcon } from "lucide-react";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { readStored, writeStored } from "@repo/ui/lib/stored";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "cn";

import type { AgentThread } from "@repo/contract/agent/agent-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { ReadFallback, useHost } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";
import { readStateOf } from "@repo/plugin-sdk/read-state";

import { CopilotComposer } from "./copilot-composer";
import type { ComposerStatus } from "./copilot-composer";
import { CopilotError } from "./copilot-error";
import { CopilotWelcome } from "./copilot-welcome";
import { PersonMessage } from "./person-message";
import { ThreadConversation } from "./thread-conversation";
import { ThreadList } from "./thread-list";
import type { SentMessage } from "./thread-state";

/** Where the thread last open in `workspace` is remembered: each has its own threads. */
const threadKeyOf = (workspace: string) => `dataembed:copilot-thread:${workspace}`;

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
const startStatus = (unavailable: string | null, pending: boolean): ComposerStatus => {
  if (unavailable !== null) {
    return { kind: "off", reason: "The copilot isn't available here." };
  }
  return pending ? { kind: "sending" } : { kind: "ready" };
};

const NewThread = ({
  composerRef,
  onStarted,
  unavailable,
}: {
  composerRef: Ref<HTMLTextAreaElement>;
  onStarted: (thread: AgentThread, first: SentMessage) => void;
  unavailable: string | null;
}) => {
  const { orpc, slug } = useHost();
  // A failure shows in the thread, with a retry.
  const starting = useMutation(
    orpc.agent.start.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ messageId, thread }, { context, message }) =>
        onStarted(thread, {
          context: jsonObjectSchema.safeParse(context).data ?? {},
          messageId,
          text: message,
        }),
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
            <PersonMessage>{sent.message}</PersonMessage>
            {starting.isPending ? <LoadingState label="Starting the thread" /> : null}
            {starting.error ? (
              <CopilotError
                message={starting.error.message}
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
  // Null on the server, the stored id once hydrating: both render the threads loading, since no
  // snapshot carries `agent.list`. Prefetching it would make the docked panel mismatch.
  const [activeId, setActiveId] = useState<string | null>(() => readStored(threadKeyOf(slug)));
  const [started, setStarted] = useState<{
    first: SentMessage | null;
    thread: AgentThread;
  } | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  // The host's side-panel shortcut, which closes the copilot docked there.
  const closeHint = useHotkeyLabel("Mod+J");
  const threads = readStateOf(
    useQuery(orpc.agent.list.queryOptions({ input: { workspace: slug } })),
  );

  const listed = threads.kind === "ready" ? threads.data.threads : [];
  // A thread just started shows before the list refetches with it, and with its first message
  // before its history brings it: until the person sends in it again, since from then its history
  // says what became of that message, and a conversation opened anew would bring it back.
  const startedActive = started?.thread.id === activeId ? started : null;
  const firstAnswered = (threadId: string) =>
    setStarted((before) => (before?.thread.id === threadId ? { ...before, first: null } : before));
  const active = listed.find((thread) => thread.id === activeId) ?? startedActive?.thread ?? null;

  const openThread = (threadId: string | null) => {
    setActiveId(threadId);
    writeStored(threadKeyOf(slug), threadId);
    setView("chat");
  };

  const renderChat = () => {
    if (active) {
      return (
        <ThreadConversation
          key={active.id}
          composerRef={composer}
          first={startedActive?.first ?? null}
          thread={active}
          onNew={() => openThread(null)}
          onSend={() => firstAnswered(active.id)}
        />
      );
    }
    if (threads.kind !== "ready") {
      return (
        <ReadFallback
          className="p-3"
          read={threads}
          loading={<LoadingState className="m-4" label="Loading threads" />}
        />
      );
    }
    return (
      <NewThread
        key={activeId}
        composerRef={composer}
        unavailable={threads.data.unavailable}
        onStarted={(thread, first) => {
          setStarted({ first, thread });
          openThread(thread.id);
        }}
      />
    );
  };

  // Back from the list, typing goes to the chat again: a hidden composer keeps no focus, and the
  // chat stays mounted, so its autoFocus doesn't run.
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus: back from the list of threads, the composer can take it only once the render that unhides it has committed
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
          label="Threads"
          pressed={view === "history"}
          onClick={() => setView(view === "history" ? "chat" : "history")}
        >
          <HistoryIcon />
        </HeaderButton>
        <h2 className="min-w-0 flex-1 truncate px-1 text-sm font-medium">
          {view === "history" ? "Threads" : (active?.title ?? "Copilot")}
        </h2>
        <HeaderButton label="New thread" onClick={() => openThread(null)}>
          <PlusIcon />
        </HeaderButton>
        <HeaderButton label="Close copilot" shortcut={closeHint} onClick={() => context.close()}>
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
