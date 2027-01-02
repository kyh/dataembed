"use client";

import type { JsonObject } from "@repo/contract/value/value-schema";
import type { PageContext } from "@repo/plugin-sdk/app";
import { useHost, usePageContext } from "@repo/plugin-sdk/app";
import type { BarSize } from "@repo/plugin-sdk/contributions/panels";
import { Button } from "@repo/ui/components/button";
import { InputGroup, InputGroupTextarea } from "@repo/ui/components/input-group";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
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
import { useState } from "react";
import type { KeyboardEvent, ReactNode, Ref } from "react";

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

export interface BarSizeProps {
  /** The host's views and data button. */
  menu: ReactNode;
  onSizeChange: (size: BarSize) => void;
  size: BarSize;
}

const BarButton = ({
  children,
  label,
  onClick,
  shortcut,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  shortcut?: string;
}) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent side="top">
      {label}
      {shortcut === undefined ? null : <Kbd>{shortcut}</Kbd>}
    </TooltipContent>
  </Tooltip>
);

const SizeButtons = ({
  onNew,
  onSizeChange,
  size,
}: Omit<BarSizeProps, "menu"> & { onNew?: () => void }) => {
  const hint = useHotkeyLabel("Mod+J");
  const folded = size === "folded";

  return (
    <>
      {folded && onNew ? (
        <BarButton
          label="New thread"
          onClick={() => {
            onNew();
            onSizeChange("full");
          }}
        >
          <PlusIcon />
        </BarButton>
      ) : null}
      {size === "peek" ? (
        <BarButton
          label="Show the whole conversation"
          onClick={() => {
            onSizeChange("full");
          }}
        >
          <ChevronUpIcon />
        </BarButton>
      ) : null}
      <BarButton
        label={folded ? "Open the conversation" : "Fold the conversation"}
        shortcut={hint}
        onClick={() => {
          onSizeChange(folded ? "full" : "folded");
        }}
      >
        {folded ? <MessageSquareIcon /> : <ChevronDownIcon />}
      </BarButton>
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
      className="inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md bg-fill-hover px-1.5 text-xs font-normal"
    >
      <AtSignIcon className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
};

interface CopilotComposerProps extends BarSizeProps {
  /** After the page chip: what else the next message goes with, such as a new thread's profile. */
  addon?: ReactNode;
  /** What the box starts with: a message the copilot was asked, for the person to send. */
  draft?: string;
  inputRef: Ref<HTMLTextAreaElement>;
  /** With what the page shows as the message is sent: the copilot reads it for that turn. */
  onSend: (message: string, context: JsonObject) => void;
  status: ComposerStatus;
  /** The thread a message continues, or none for a new one: folded, only the box can say which. */
  thread?: { onNew: () => void; title: string };
}

const placeholderOf = ({
  size,
  status,
  thread,
}: Pick<CopilotComposerProps, "size" | "status" | "thread">) => {
  if (status.kind === "off") {
    return status.reason;
  }

  return thread && size === "folded" ? `Continue: ${thread.title}` : "Ask for anything";
};

export const CopilotComposer = ({
  addon,
  draft = "",
  inputRef,
  menu,
  onSend,
  onSizeChange,
  size,
  status,
  thread,
}: CopilotComposerProps) => {
  const context = usePageContext();
  const [value, setValue] = useState(draft);
  const off = status.kind === "off";
  const canSend = acceptsSend(status) && value.trim().length > 0;

  const submit = () => {
    if (canSend) {
      setValue("");
      onSend(value.trim(), toTurnContext(context, window.location.pathname));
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
      {size === "folded" ? null : (
        <div className="flex items-center gap-1.5 px-3 pt-2 empty:hidden">
          <ContextChip context={context} />
          {addon}
        </div>
      )}
      <InputGroup
        variant="bare"
        data-disabled={off}
        className="items-end gap-1 p-2 [&_button]:my-0.5 touch:[&_button]:my-1"
      >
        {menu}
        <InputGroupTextarea
          ref={inputRef}
          aria-label="Message the copilot"
          autoFocus={size !== "folded"}
          value={value}
          disabled={off}
          placeholder={placeholderOf({ size, status, thread })}
          rows={1}
          onChange={(event) => {
            setValue(event.target.value);
          }}
          onKeyDown={onKeyDown}
          className="max-h-40 min-h-(--control) placeholder:truncate px-2 py-1.5 touch:py-2"
        />
        <SizeButtons onNew={thread?.onNew} size={size} onSizeChange={onSizeChange} />
        {status.kind === "running" ? (
          <Button
            type="button"
            size="icon-sm"
            variant="secondary"
            aria-label={status.stopping ? "Stopping" : "Stop"}
            loading={status.stopping}
            onClick={() => {
              status.onStop();
            }}
          >
            <SquareIcon className="size-3 fill-current" />
          </Button>
        ) : (
          <Button type="submit" size="icon-sm" aria-label="Send" disabled={!canSend}>
            <ArrowUpIcon />
          </Button>
        )}
      </InputGroup>
    </form>
  );
};
