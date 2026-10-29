"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { ArrowUpIcon, SquareIcon } from "lucide-react";
import { cn } from "cn";

import { Button } from "@repo/ui/components/button";

interface PromptInputProps {
  /** Focus the textarea as it mounts (a composer that just opened is where typing goes). */
  autoFocus?: boolean;
  /** Extra controls on the left of the toolbar (context chips, a model hint). */
  children?: ReactNode;
  className?: string;
  /** Nothing can be typed or sent (e.g. AI isn't configured). */
  disabled?: boolean;
  /** Accessible name of the textarea. */
  label?: string;
  onChange: (value: string) => void;
  /** Stops the running turn; when set and `running`, the send button becomes a stop button. */
  onStop?: () => void;
  onSubmit: (value: string) => void;
  placeholder?: string;
  /** A turn is in progress. */
  running?: boolean;
  /** Sending is blocked for now (a request in flight) without disabling typing. */
  submitDisabled?: boolean;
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
  disabled = false,
  label = "Message",
  onChange,
  onStop,
  onSubmit,
  placeholder = "Ask anything…",
  running = false,
  submitDisabled = false,
  value,
}: PromptInputProps) => {
  const canSend = !disabled && !submitDisabled && value.trim().length > 0;
  const showStop = running && onStop !== undefined;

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
      data-disabled={disabled || undefined}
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
        aria-label={label}
        autoFocus={autoFocus}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        rows={1}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        className="field-sizing-content max-h-48 min-h-11 w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      <div className="flex min-w-0 items-center justify-between gap-2 px-2 pb-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">{children}</div>
        {showStop ? (
          <Button
            type="button"
            size="icon-sm"
            variant="secondary"
            aria-label="Stop"
            className="rounded-full"
            onClick={onStop}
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
