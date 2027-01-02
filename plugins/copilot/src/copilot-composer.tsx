"use client";

import type { JsonObject } from "@repo/contract/value/value-schema";
import type { PageContext } from "@repo/plugin-sdk/app";
import { useHost, usePageContext } from "@repo/plugin-sdk/app";
import type { BarEvent, BarState } from "@repo/plugin-sdk/contributions/bar-state";
import {
  ChatBarButton,
  ChatBarInput,
  ChatBarPanel,
  ChatBarRow,
  ChatBarTray,
  useChatBarLaunch,
} from "@repo/ui/components/chat-bar";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpIcon,
  AtSignIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  MessageSquareIcon,
  PlusIcon,
  SquareIcon,
} from "lucide-react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";

import { describeTurnContext, toTurnContext } from "./turn-context.ts";

/**
 * What the composer can do now. `ready` sends. `sending`: a message is on its way, so another
 * waits. `running`: a turn is in progress; Enter still sends (unless one is on its way) and the
 * button stops the turn. `off`: nothing can be typed or sent, and its reason is the placeholder.
 */
export type ComposerStatus =
  | { kind: "ready" }
  | { kind: "sending" }
  | { kind: "running"; onStop: () => void; sending: boolean; stopping: boolean }
  | { kind: "off"; reason: string };

export const acceptsSend = (status: ComposerStatus) =>
  status.kind === "ready" || (status.kind === "running" && !status.sending);

export interface BarProps {
  bar: BarState;
  /** The host's views and data button. */
  menu: ReactNode;
  onBarEvent: (event: BarEvent) => void;
}

const SizeButtons = ({
  bar,
  onBarEvent,
  onNew,
}: Omit<BarProps, "menu"> & { onNew?: () => void }) => {
  const hint = useHotkeyLabel("Mod+J");
  const folded = bar.kind === "folded";

  return (
    <>
      {folded && onNew ? (
        <ChatBarButton
          label="New thread"
          onClick={() => {
            onNew();
            onBarEvent("expanded");
          }}
        >
          <PlusIcon />
        </ChatBarButton>
      ) : null}
      {bar.kind === "peek" ? (
        <ChatBarButton
          label="Show the whole conversation"
          onClick={() => {
            onBarEvent("expanded");
          }}
        >
          <ChevronUpIcon />
        </ChatBarButton>
      ) : null}
      <ChatBarButton
        label={folded ? "Open the conversation" : "Fold the conversation"}
        shortcut={hint}
        aria-expanded={!folded}
        onClick={() => {
          onBarEvent("toggled");
        }}
      >
        {folded ? <MessageSquareIcon /> : <ChevronDownIcon />}
      </ChatBarButton>
    </>
  );
};

const ContextChip = ({ context }: { context: PageContext }) => {
  const { orpc, slug } = useHost();

  const objects = useQuery({
    ...orpc.objects.list.queryOptions({ input: { workspace: slug } }),
    staleTime: 60_000,
  });

  const label = describeTurnContext(context, objects.data?.objects ?? []);

  if (label === null || label === "") {
    return null;
  }

  return (
    <span
      title="The copilot sees what's on this page"
      className="inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-full bg-fill-hover px-2 text-xs font-normal"
    >
      <AtSignIcon className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
};

interface CopilotComposerProps extends BarProps {
  /** After the page chip: what else the next message goes with, such as a new thread's profile. */
  addon?: ReactNode;
  /** What is typed so far: it outlives the thread it was typed in, which starts on the first send. */
  draft: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onDraftChange: (draft: string) => void;
  /** With what the page shows as the message is sent: the copilot reads it for that turn. */
  onSend: (message: string, context: JsonObject) => void;
  status: ComposerStatus;
  /** The thread a message continues, or none for a new one: folded, only the box can say which. */
  thread?: { onNew: () => void; title: string };
}

const placeholderOf = ({
  bar,
  status,
  thread,
}: Pick<CopilotComposerProps, "bar" | "status" | "thread">) => {
  if (status.kind === "off") {
    return status.reason;
  }

  return thread && bar.kind === "folded" ? `Continue: ${thread.title}` : "Ask anything";
};

export const CopilotComposer = ({
  addon,
  bar,
  draft,
  inputRef,
  menu,
  onBarEvent,
  onDraftChange,
  onSend,
  status,
  thread,
}: CopilotComposerProps) => {
  const context = usePageContext();
  const launch = useChatBarLaunch();
  const off = status.kind === "off";
  const canSend = acceptsSend(status) && draft.trim().length > 0;

  const submit = () => {
    if (canSend) {
      launch(inputRef.current);
      onDraftChange("");
      onSend(draft.trim(), toTurnContext(context, window.location.pathname));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form
      className="shrink-0"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <ChatBarPanel>
        <ChatBarTray>
          <ContextChip context={context} />
          {addon}
        </ChatBarTray>
      </ChatBarPanel>
      <ChatBarRow data-disabled={off}>
        {menu}
        <ChatBarInput
          ref={inputRef}
          aria-label="Message the copilot"
          autoFocus={bar.kind !== "folded"}
          value={draft}
          disabled={off}
          placeholder={placeholderOf({ bar, status, thread })}
          onChange={(event) => {
            onDraftChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        <SizeButtons bar={bar} onBarEvent={onBarEvent} onNew={thread?.onNew} />
        {status.kind === "running" ? (
          <ChatBarButton
            label={status.stopping ? "Stopping" : "Stop"}
            variant="secondary"
            loading={status.stopping}
            onClick={() => {
              status.onStop();
            }}
          >
            <SquareIcon className="size-3 fill-current" />
          </ChatBarButton>
        ) : (
          <ChatBarButton type="submit" label="Send" variant="default" disabled={!canSend}>
            <ArrowUpIcon />
          </ChatBarButton>
        )}
      </ChatBarRow>
    </form>
  );
};
