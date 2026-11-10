"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AtSignIcon } from "lucide-react";
import { PromptInput } from "@repo/ui/components/ai/prompt-input";
import type { PromptInputStatus } from "@repo/ui/components/ai/prompt-input";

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
  onSend: (message: string) => void;
  status: PromptInputStatus;
}

export const CopilotComposer = ({ onSend, status }: CopilotComposerProps) => {
  const [value, setValue] = useState("");
  // autoFocus: a composer appears when the panel opens or a conversation is picked, and typing goes
  // there. The text clears as it sends: until the thread echoes it, its bubble keeps it.
  return (
    <PromptInput
      autoFocus
      value={value}
      onChange={setValue}
      onSubmit={(message) => {
        setValue("");
        onSend(message);
      }}
      status={status}
      placeholder="Ask about your workspace…"
      label="Message the copilot"
    >
      <ContextChip />
    </PromptInput>
  );
};
