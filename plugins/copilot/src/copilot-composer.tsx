"use client";

import { useState } from "react";
import type { KeyboardEvent, Ref } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpIcon, AtSignIcon, SquareIcon } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@repo/ui/components/input-group";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { PageContext } from "@repo/plugin-sdk/app";
import { useHost, usePageContext } from "@repo/plugin-sdk/app";

import { describeTurnContext, toTurnContext } from "./turn-context";

/**
 * What the composer can do now. `ready` sends. `sending`: a message is on its way, so another
 * waits. `running`: a turn is in progress; Enter still sends (unless one is on its way) and the
 * button stops the turn. `off`: nothing can be typed or sent, and its reason is the placeholder.
 */
export type ComposerStatus =
  | { kind: "ready" }
  | { kind: "sending" }
  | { kind: "running"; onStop: () => void; sending: boolean }
  | { kind: "off"; reason: string };

export const acceptsSend = (status: ComposerStatus) =>
  status.kind === "ready" || (status.kind === "running" && !status.sending);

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
      className="inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md border bg-muted/40 px-1.5 text-xs font-normal"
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
  status: ComposerStatus;
}

// The only part of the copilot that follows the page, so a selection re-renders it alone. Enter
// sends, Shift+Enter makes a new line, and never mid IME composition.
export const CopilotComposer = ({ inputRef, onSend, status }: CopilotComposerProps) => {
  const context = usePageContext();
  const [value, setValue] = useState("");
  const off = status.kind === "off";
  const canSend = acceptsSend(status) && value.trim().length > 0;

  // The text clears as it sends: until the thread echoes it, its bubble keeps it.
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

  // autoFocus: a composer appears when the panel opens or a thread is picked, and typing goes
  // there.
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <InputGroup data-disabled={off} className="rounded-xl bg-background">
        <InputGroupTextarea
          ref={inputRef}
          aria-label="Message the copilot"
          autoFocus
          value={value}
          disabled={off}
          placeholder={off ? status.reason : "Ask about your workspace…"}
          rows={1}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          className="max-h-48 min-h-11 px-3 disabled:cursor-not-allowed"
        />
        <InputGroupAddon align="block-end">
          <ContextChip context={context} />
          {status.kind === "running" ? (
            <InputGroupButton
              size="icon-sm"
              variant="secondary"
              aria-label="Stop"
              className="ml-auto rounded-full"
              onClick={() => status.onStop()}
            >
              <SquareIcon className="size-3 fill-current" />
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              size="icon-sm"
              variant="default"
              aria-label="Send"
              className="ml-auto rounded-full"
              disabled={!canSend}
            >
              <ArrowUpIcon />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
};
