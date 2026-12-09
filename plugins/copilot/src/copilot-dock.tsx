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
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { readStored, writeStored } from "@repo/ui/lib/stored";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { HistoryIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";

import { CopilotComposer } from "./copilot-composer.tsx";
import type { ComposerStatus } from "./copilot-composer.tsx";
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
      {shortcut !== undefined && shortcut !== "" ? <Kbd>{shortcut}</Kbd> : null}
    </TooltipContent>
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
  onStarted,
  unavailable,
}: {
  composerRef: Ref<HTMLTextAreaElement>;
  draft: string;
  onStarted: (thread: Thread, first: SentMessage) => void;
  unavailable: string | null;
}) => {
  const { orpc, slug } = useHost();
  const [picked, setPicked] = useState<{ profile: string | null } | null>(null);
  const plugins = useQuery(orpc.plugins.list.queryOptions({ input: { workspace: slug } }));

  const shell = useQuery(
    orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace: slug } }),
  );

  const profiles = pickableProfiles(plugins.data?.plugins ?? []);
  const templateProfile = shell.data?.layout.template?.profile ?? null;

  const templateHolds = !plugins.isSuccess || profiles.some(({ id }) => id === templateProfile);
  const startingProfile = templateHolds ? templateProfile : null;
  const profile = picked === null ? startingProfile : picked.profile;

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
    starting.mutate({ context, message, profile: profile ?? undefined, workspace: slug });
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
                onRetry={() => {
                  starting.mutate(sent);
                }}
              />
            ) : null}
          </div>
        )}
      </div>
      <div className="shrink-0 p-3 pt-0">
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
          onSend={start}
          status={startStatus(unavailable, starting.isPending)}
        />
      </div>
    </div>
  );
};

export const CopilotDock = ({ context }: PanelProps<"beside">) => {
  const { orpc, slug } = useHost();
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
  const closeHint = useHotkeyLabel("Mod+J");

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

  const renderChat = () => {
    if (active) {
      return (
        <ThreadConversation
          key={active.id}
          composerRef={composer}
          first={startedActive?.first ?? null}
          thread={active}
          onNew={() => {
            openThread(null);
          }}
          onSend={() => {
            firstAnswered(active.id);
          }}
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
        draft={draft ?? ""}
        unavailable={threads.data.unavailable}
        onStarted={(thread, first) => {
          setStarted({ first, thread });
          openThread(thread.id);
        }}
      />
    );
  };

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus: back from the list of threads, the composer can take it only once the render that unhides it has committed
  useEffect(() => {
    if (view === "chat") {
      composer.current?.focus();
    }
  }, [view]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-13 shrink-0 items-center gap-1 border-b px-2.5">
        <HeaderButton
          label="Threads"
          pressed={view === "history"}
          onClick={() => {
            setView(view === "history" ? "chat" : "history");
          }}
        >
          <HistoryIcon />
        </HeaderButton>
        <h2 className="min-w-0 flex-1 truncate px-1 text-title font-[560]">
          {view === "history" ? "Threads" : (active?.title ?? "Copilot")}
        </h2>
        <HeaderButton
          label="New thread"
          onClick={() => {
            openThread(null);
          }}
        >
          <PlusIcon />
        </HeaderButton>
        <HeaderButton
          label="Close copilot"
          shortcut={closeHint}
          onClick={() => {
            context.close();
          }}
        >
          <XIcon />
        </HeaderButton>
      </header>
      <div className={cn("min-h-0 flex-1 overflow-y-auto", view === "chat" && "hidden")}>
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
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col", view === "history" && "hidden")}>
        {renderChat()}
      </div>
    </div>
  );
};
