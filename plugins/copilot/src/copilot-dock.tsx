"use client";

import { pickableProfiles } from "@repo/contract/plugin/plugin-schema";
import type { Thread } from "@repo/contract/thread/thread-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { ReadFallback, useHost } from "@repo/plugin-sdk/app";
import { shownIn } from "@repo/plugin-sdk/contributions/bar-state";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { LoadingState } from "@repo/ui/components/ai/loading-state";
import {
  ChatBarButton,
  ChatBarHeader,
  ChatBarPanel,
  ChatBarRow,
  ChatBarTitle,
} from "@repo/ui/components/chat-bar";
import { readStored, writeStored } from "@repo/ui/lib/stored";
import { useMutation, useQuery } from "@tanstack/react-query";
import { HistoryIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

import { ConversationArea } from "./conversation-area.tsx";
import { CopilotComposer } from "./copilot-composer.tsx";
import type { BarProps, ComposerStatus } from "./copilot-composer.tsx";
import { CopilotError } from "./copilot-error.tsx";
import { CopilotWelcome } from "./copilot-welcome.tsx";
import { PersonMessage } from "./person-message.tsx";
import { ProfilePicker } from "./profile-picker.tsx";
import { ThreadConversation } from "./thread-conversation.tsx";
import { ThreadList } from "./thread-list.tsx";
import type { SentMessage } from "./thread-state.ts";

const threadKeyOf = (workspace: string) => `dataembed:copilot-thread:${workspace}`;

const startStatus = (unavailable: string | null, pending: boolean) => {
  if (unavailable !== null) {
    return { kind: "off", reason: "The copilot isn't available here." } satisfies ComposerStatus;
  }

  return (pending ? { kind: "sending" } : { kind: "ready" }) satisfies ComposerStatus;
};

const NewThread = ({
  bar,
  composerRef,
  draft,
  list,
  menu,
  onBarEvent,
  onDraftChange,
  onSend,
  onStarted,
  unavailable,
}: BarProps & {
  composerRef: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  list: ReactNode;
  onDraftChange: (draft: string) => void;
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
    onBarEvent("sent");
    onSend();
    starting.mutate({ context, message, profile: profile ?? undefined, workspace: slug });
  };

  const sent = starting.isPending || starting.isError ? starting.variables : null;

  return (
    <div className="flex min-h-0 flex-col">
      <ConversationArea bar={bar} list={list} className="overflow-y-auto overscroll-contain">
        {sent === null ? (
          <CopilotWelcome unavailable={unavailable} />
        ) : (
          <div className="flex flex-col gap-3.5 px-4 pt-4 pb-3">
            <PersonMessage gliding>{sent.message}</PersonMessage>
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
        bar={bar}
        onBarEvent={onBarEvent}
        onDraftChange={onDraftChange}
      />
    </div>
  );
};

export const CopilotDock = ({ context }: PanelProps<"bar">) => {
  const { orpc, slug } = useHost();
  const { menu, onEvent, state: bar } = context;
  const [view, setView] = useState<"chat" | "history">("chat");
  const [draft, setDraft] = useState(context.asked ?? "");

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
    setActiveId(threadId);
    writeStored(threadKeyOf(slug), threadId);
    setView("chat");
  };

  const shown = shownIn(bar);
  const listing = view === "history" && shown === "full";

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
          draft={draft}
          first={startedActive?.first ?? null}
          list={list}
          menu={menu}
          bar={bar}
          thread={active}
          onBarEvent={onEvent}
          onDraftChange={setDraft}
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
        <ChatBarRow className="items-center px-4">
          <ReadFallback read={threads} loading={null} />
        </ChatBarRow>
      );
    }

    return (
      <NewThread
        key={activeId}
        composerRef={composer}
        draft={draft}
        onDraftChange={setDraft}
        list={list}
        menu={menu}
        bar={bar}
        unavailable={threads.data.unavailable}
        onSend={() => {
          setView("chat");
        }}
        onBarEvent={onEvent}
        onStarted={(thread, first) => {
          setStarted({ first, thread });
          openThread(thread.id);
        }}
      />
    );
  };

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus: opened, or back from the list of threads, the composer can take it only once the render that shows it has committed
  useEffect(() => {
    if (view === "chat" && bar.kind === "full") {
      composer.current?.focus();
    }
  }, [bar.kind, view]);

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape from anywhere in the open conversation folds it
    <div
      className="flex min-h-0 flex-col"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && bar.kind !== "folded") {
          event.stopPropagation();
          onEvent("folded");
          composer.current?.focus();
        }
      }}
    >
      {shown === "full" ? (
        <ChatBarPanel>
          <ChatBarHeader>
            <ChatBarButton
              label="Threads"
              aria-pressed={listing}
              onClick={() => {
                setView(listing ? "chat" : "history");
              }}
            >
              <HistoryIcon />
            </ChatBarButton>
            <ChatBarTitle>{listing ? "Threads" : (active?.title ?? "New thread")}</ChatBarTitle>
            <ChatBarButton
              label="New thread"
              onClick={() => {
                openThread(null);
              }}
            >
              <PlusIcon />
            </ChatBarButton>
          </ChatBarHeader>
        </ChatBarPanel>
      ) : null}
      {renderChat()}
    </div>
  );
};
