"use client";

import type { KeyboardEvent, ReactNode, Ref } from "react";
import { ArrowUpIcon, SquareIcon } from "lucide-react";
import { cn } from "cn";

import { Button } from "@repo/ui/components/button";

/**
 * What the composer can do now. `ready` sends. `sending`: a message is on its way, so another
 * waits. `running`: a turn is in progress; Enter still sends (unless one is on its way) and the
 * button stops the turn. `off`: nothing can be typed or sent, and its reason is the placeholder.
 */
export type PromptInputStatus =
  | { kind: "ready" }
  | { kind: "sending" }
  | { kind: "running"; onStop: () => void; sending: boolean }
  | { kind: "off"; reason: string };

export const acceptsSend = (status: PromptInputStatus) =>
  status.kind === "ready" || (status.kind === "running" && !status.sending);

interface PromptInputProps {
  /** Focus the textarea as it mounts (a composer that just opened is where typing goes). */
  autoFocus?: boolean;
  /** Extra controls on the left of the toolbar (context chips, a model hint). */
  children?: ReactNode;
  className?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
  /** Accessible name of the textarea. */
  label?: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  placeholder?: string;
  status: PromptInputStatus;
  value: string;
}

/**
 * The composer: a growing textarea that sends on Enter (Shift+Enter for a new line, and never
 * mid IME composition), with a send button that turns into stop while a turn runs.
 */
export const PromptInput = ({
  autoFocus = false,
  children,
  className,
  inputRef,
  label = "Message",
  onChange,
  onSubmit,
  placeholder = "Ask anything…",
  status,
  value,
}: PromptInputProps) => {
  const off = status.kind === "off";
  const canSend = acceptsSend(status) && value.trim().length > 0;

  const submit = () => {
    if (canSend) {
      onSubmit(value.trim());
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
      data-slot="prompt-input"
      data-disabled={off || undefined}
      className={cn(
        "flex w-full min-w-0 flex-col rounded-xl border border-input bg-background shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 data-disabled:opacity-60 dark:bg-input/30",
        className,
      )}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <textarea
        ref={inputRef}
        aria-label={label}
        autoFocus={autoFocus}
        value={value}
        disabled={off}
        placeholder={off ? status.reason : placeholder}
        rows={1}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        className="field-sizing-content max-h-48 min-h-11 w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      <div className="flex min-w-0 items-center justify-between gap-2 px-2 pb-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">{children}</div>
        {status.kind === "running" ? (
          <Button
            type="button"
            size="icon-sm"
            variant="secondary"
            aria-label="Stop"
            className="rounded-full"
            onClick={() => status.onStop()}
          >
            <SquareIcon className="size-3 fill-current" />
          </Button>
        ) : (
          <Button
            type="submit"
            size="icon-sm"
            aria-label="Send"
            className="rounded-full"
            disabled={!canSend}
          >
            <ArrowUpIcon />
          </Button>
        )}
      </div>
    </form>
  );
};
