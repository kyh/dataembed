"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AtSignIcon } from "lucide-react";
import { PromptInput } from "@repo/ui/components/ai/prompt-input";

import { useHost, usePageContext } from "@repo/plugin-sdk/app";

import { describeTurnContext } from "./turn-context";

const ContextChip = () => {
  const context = usePageContext();
  const { orpc, slug } = useHost();
  const objects = useQuery({
    ...orpc.objects.list.queryOptions({ input: { workspace: slug } }),
    staleTime: 60_000,
  });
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
  disabled?: boolean;
  onSend: (message: string) => void;
  onStop?: () => void;
  placeholder?: string;
  /** A turn is running: Enter still sends (it steers the turn), the button stops it. */
  running?: boolean;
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
  // autoFocus: a composer appears when the panel opens or a conversation is picked, and typing goes
  // there.
  return (
    <PromptInput
      autoFocus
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
    >
      <ContextChip />
    </PromptInput>
  );
};
