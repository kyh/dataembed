"use client";

import { useState } from "react";
import type { Ref } from "react";
import { useQuery } from "@tanstack/react-query";
import { AtSignIcon } from "lucide-react";
import { PromptInput } from "@repo/ui/components/ai/prompt-input";
import type { PromptInputStatus } from "@repo/ui/components/ai/prompt-input";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { PageContext } from "@repo/plugin-sdk/app";
import { useHost, usePageContext } from "@repo/plugin-sdk/app";

import { describeTurnContext, toTurnContext } from "./turn-context";

const ContextChip = ({ context }: { context: PageContext }) => {
  const { orpc, slug } = useHost();
  const objects = useQuery({
    ...orpc.objects.list.queryOptions({ input: { workspace: slug } }),
    staleTime: 60_000,
  });
  const label = describeTurnContext(context, objects.data?.objects ?? []);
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
  inputRef: Ref<HTMLTextAreaElement>;
  /** With what the page shows as the message is sent: the copilot reads it for that turn. */
  onSend: (message: string, context: JsonObject) => void;
  status: PromptInputStatus;
}

// The only part of the copilot that follows the page, so a selection re-renders it alone.
export const CopilotComposer = ({ inputRef, onSend, status }: CopilotComposerProps) => {
  const context = usePageContext();
  const [value, setValue] = useState("");
  // autoFocus: a composer appears when the panel opens or a conversation is picked, and typing goes
  // there. The text clears as it sends: until the thread echoes it, its bubble keeps it.
  return (
    <PromptInput
      autoFocus
      inputRef={inputRef}
      value={value}
      onChange={setValue}
      onSubmit={(message) => {
        setValue("");
        onSend(message, toTurnContext(context, window.location.pathname));
      }}
      status={status}
      placeholder="Ask about your workspace…"
      label="Message the copilot"
    >
      <ContextChip context={context} />
    </PromptInput>
  );
};
