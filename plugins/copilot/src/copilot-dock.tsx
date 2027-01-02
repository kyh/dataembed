"use client";

import { pickableProfiles } from "@repo/contract/plugin/plugin-schema";
import type { Thread } from "@repo/contract/thread/thread-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { ReadFallback, useHost } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import { Button } from "@repo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { readStored, writeStored } from "@repo/ui/lib/stored";
import { useMutation, useQuery } from "@tanstack/react-query";
import { HistoryIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";

import { ConversationArea } from "./conversation-area.tsx";
import { CopilotComposer } from "./copilot-composer.tsx";
import type { BarSizeProps, ComposerStatus } from "./copilot-composer.tsx";
import { CopilotError } from "./copilot-error.tsx";
import { CopilotWelcome } from "./copilot-welcome.tsx";
import { PersonMessage } from "./person-message.tsx";
import { ProfilePicker } from "./profile-picker.tsx";
import { ThreadConversation } from "./thread-conversation.tsx";
import { ThreadList } from "./thread-list.tsx";
import type { SentMessage } from "./thread-state.ts";

const threadKeyOf = (workspace: string) => `dataembed:copilot-thread:${workspace}`;

const HeaderButton = ({
  children,
  label,
  onClick,
  pressed,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  pressed?: boolean;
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
    <TooltipContent side="top">{label}</TooltipContent>
  </Tooltip>
);

const startStatus = (unavailable: string | null, pending: boolean) => {
  if (unavailable !== null) {
    return { kind: "off", reason: "The copilot isn't available here." } satisfies ComposerStatus;
  }

  return (pending ? { kind: "sending" } : { kind: "ready" }) satisfies ComposerStatus;
};

const NewThread = ({
  composerRef,
  draft,
  list,
  menu,
  onSend,
  onSizeChange,
  onStarted,
  size,
  unavailable,
}: BarSizeProps & {
  composerRef: Ref<HTMLTextAreaElement>;
  draft: string;
  list: ReactNode;
  onSend: () => void;
  onStarted: (thread: Thread, first: SentMessage) => void;
  unavailable: string | null;
}) => {
  const { orpc, slug } = useHost();
  const [picked, setPicked] = useState<{ profile: string | null } | null>(null);
  const plugins = useQuery(orpc.plugins.list.queryOptions({ input: { workspace: slug } }));

  const profiles = pickableProfiles(plugins.data?.plugins ?? []);
  const profile = picked?.profile ?? null;

  const starting = useMutation(
    orpc.threads.start.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ messageId, thread }, { context, message }) => {
        onStarted(thread, {
          context: jsonObjectSchema.safeParse(context).data ?? {},
          messageId,
          text: message,
        });
      },
    }),
  );

  const start = (message: string, context: JsonObject) => {
    onSizeChange(size === "folded" ? "peek" : size);
    onSend();
    starting.mutate({ context, message, profile: profile ?? undefined, workspace: slug });
  };

  const sent = starting.isPending || starting.isError ? starting.variables : null;

  return (
    <div className="flex min-h-0 flex-col">
      <ConversationArea
        empty={sent === null && unavailable === null}
        list={list}
        size={size}
        className="overflow-y-auto"
      >
        {sent === null ? (
          <CopilotWelcome unavailable={unavailable} />
        ) : (
          <div className="flex flex-col gap-5 px-3 py-4">
            <PersonMessage>{sent.message}</PersonMessage>
            {starting.isPending ? <LoadingState label="Starting the thread" /> : null}
            {starting.error ? (
              <CopilotError
                message={starting.error.message}
                onRetry={() => {
                  starting.mutate(sent);
                }}
              />
            ) : null}
          </div>
        )}
      </ConversationArea>
      <CopilotComposer
        addon={
          profiles.length === 0 ? null : (
            <ProfilePicker
              picked={profile}
              profiles={profiles}
              onPick={(next) => {
                setPicked({ profile: next });
              }}
            />
          )
        }
        draft={draft}
        inputRef={composerRef}
        menu={menu}
        onSend={start}
        status={startStatus(unavailable, starting.isPending)}
        size={size}
        onSizeChange={onSizeChange}
      />
    </div>
  );
};

export const CopilotDock = ({ context }: PanelProps<"bar">) => {
  const { orpc, slug } = useHost();
  const { menu, onSizeChange, size } = context;
  const [view, setView] = useState<"chat" | "history">("chat");
  const [draft, setDraft] = useState(context.asked);

  const [activeId, setActiveId] = useState<string | null>(() =>
    context.asked === null ? readStored(threadKeyOf(slug)) : null,
  );

  const [started, setStarted] = useState<{
    first: SentMessage | null;
    thread: Thread;
  } | null>(null);

  const composer = useRef<HTMLTextAreaElement>(null);

  const threads = readStateOf(
    useQuery(orpc.threads.list.queryOptions({ input: { workspace: slug } })),
  );

  const listed = threads.kind === "ready" ? threads.data.threads : [];
  const startedActive = started?.thread.id === activeId ? started : null;

  const firstAnswered = (threadId: string) => {
    setStarted((before) => (before?.thread.id === threadId ? { ...before, first: null } : before));
  };

  const active = listed.find((thread) => thread.id === activeId) ?? startedActive?.thread ?? null;

  const openThread = (threadId: string | null) => {
    setDraft(null);
    setActiveId(threadId);
    writeStored(threadKeyOf(slug), threadId);
    setView("chat");
  };

  const listing = view === "history" && size === "full";

  const list = listing ? (
    <ThreadList
      threads={threads}
      activeId={activeId}
      onOpen={(thread) => {
        openThread(thread.id);
      }}
      onDeleted={(threadId) => {
        if (threadId === activeId) {
          openThread(null);
        }
      }}
    />
  ) : null;

  const renderChat = () => {
    if (active) {
      return (
        <ThreadConversation
          key={active.id}
          composerRef={composer}
          first={startedActive?.first ?? null}
          list={list}
          menu={menu}
          size={size}
          thread={active}
          onSizeChange={onSizeChange}
          onNew={() => {
            openThread(null);
          }}
          onSend={() => {
            firstAnswered(active.id);
            setView("chat");
          }}
        />
      );
    }

    if (threads.kind !== "ready") {
      return (
        <ReadFallback
          className="p-3"
          read={threads}
          loading={<div className="h-[calc(var(--control)+1rem)]" />}
        />
      );
    }

    return (
      <NewThread
        key={activeId}
        composerRef={composer}
        draft={draft ?? ""}
        list={list}
        menu={menu}
        size={size}
        unavailable={threads.data.unavailable}
        onSend={() => {
          setView("chat");
        }}
        onSizeChange={onSizeChange}
        onStarted={(thread, first) => {
          setStarted({ first, thread });
          openThread(thread.id);
        }}
      />
    );
  };

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus: opened, or back from the list of threads, the composer can take it only once the render that shows it has committed
  useEffect(() => {
    if (view === "chat" && size === "full") {
      composer.current?.focus();
    }
  }, [size, view]);

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape from anywhere in the open conversation folds it
    <div
      className="flex min-h-0 flex-col"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && size !== "folded") {
          event.stopPropagation();
          onSizeChange("folded");
          composer.current?.focus();
        }
      }}
    >
      {size === "full" ? (
        <header className="flex h-11 shrink-0 items-center gap-1 border-b px-2">
          <HeaderButton
            label="Threads"
            pressed={listing}
            onClick={() => {
              setView(listing ? "chat" : "history");
            }}
          >
            <HistoryIcon />
          </HeaderButton>
          <h2 className="min-w-0 flex-1 truncate px-1 text-(length:--ui-text) font-[560]">
            {listing ? "Threads" : (active?.title ?? "New thread")}
          </h2>
          <HeaderButton
            label="New thread"
            onClick={() => {
              openThread(null);
            }}
          >
            <PlusIcon />
          </HeaderButton>
        </header>
      ) : null}
      {renderChat()}
    </div>
  );
};
