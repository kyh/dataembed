"use client";

import { Button } from "@repo/ui/components/button";
import { SparklesIcon } from "lucide-react";

import { useAskCopilot } from "#/components/chat-bar/use-ask-copilot.ts";

/**
 * How agent config changes: by asking the copilot, which writes it as a workspace plugin, with Undo.
 * `prompt` opens a new thread with it in the box; where the copilot isn't in the chat bar, a note.
 */
export const AskToChange = ({ label, prompt }: { label: string; prompt: string }) => {
  const ask = useAskCopilot();

  return ask ? (
    <Button
      size="sm"
      variant="secondary"
      onClick={() => {
        ask(prompt);
      }}
    >
      <SparklesIcon data-icon="inline-start" />
      {label}
    </Button>
  ) : (
    <span className="text-xs text-muted-foreground">{label}: open the copilot and ask.</span>
  );
};
