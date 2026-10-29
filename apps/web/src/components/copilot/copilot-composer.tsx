"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AtSignIcon } from "lucide-react";
import { PromptInput } from "@repo/ui/components/ai/prompt-input";

import { usePageContext } from "@/components/app/page-context";
import { orpc } from "@/orpc/client";

import { describeTurnContext } from "./turn-context";

/** Shows what the next message will be about: the object, selection or record on screen. */
const ContextChip = () => {
  const context = usePageContext();
  const objects = useQuery({ ...orpc.objects.list.queryOptions({ input: {} }), staleTime: 60_000 });
  const object =
    objects.data?.objects.find(
      (candidate) => candidate.slug === context.objectSlug || candidate.id === context.objectId,
    ) ?? null;
  const label = describeTurnContext(context, object);
  if (!label) {
    return null;
  }
  return (
    <span
      title="The copilot sees what's on this page"
      className="inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md border bg-muted/40 px-1.5 text-xs text-muted-foreground"
    >
      <AtSignIcon className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
};

interface CopilotComposerProps {
  /** Typing and sending are off (AI isn't configured). */
  disabled?: boolean;
  /** Sends the message; the composer clears itself. */
  onSend: (message: string) => void;
  onStop?: () => void;
  placeholder?: string;
  /** A turn is running: Enter still sends (it steers the turn), the button stops it. */
  running?: boolean;
  /** Sending is blocked for a moment (a request in flight, a session resuming). */
  submitDisabled?: boolean;
}

export const CopilotComposer = ({
  disabled = false,
  onSend,
  onStop,
  placeholder = "Ask about your workspace…",
  running = false,
  submitDisabled = false,
}: CopilotComposerProps) => {
  const [value, setValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // A composer appears when the panel opens or a conversation is picked: typing goes there.
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);
  return (
    <PromptInput
      value={value}
      onChange={setValue}
      onSubmit={(message) => {
        setValue("");
        onSend(message);
      }}
      onStop={onStop}
      running={running}
      disabled={disabled}
      submitDisabled={submitDisabled}
      placeholder={placeholder}
      label="Message the copilot"
      textareaRef={textareaRef}
    >
      <ContextChip />
    </PromptInput>
  );
};
