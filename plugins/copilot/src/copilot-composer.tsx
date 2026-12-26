"use client";

import type { JsonObject } from "@repo/contract/value/value-schema";
import type { PageContext } from "@repo/plugin-sdk/app";
import { useHost, useIsVisitor, usePageContext } from "@repo/plugin-sdk/app";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@repo/ui/components/input-group";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpIcon, AtSignIcon, SquareIcon } from "lucide-react";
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
      className="inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md border bg-muted/40 px-1.5 text-xs font-normal"
    >
      <AtSignIcon className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
};

interface CopilotComposerProps {
  /** Beside the page chip: what else the next message goes with, such as a new thread's profile. */
  addon?: ReactNode;
  /** What the box starts with: a message the copilot was asked, for the person to send. */
  draft?: string;
  inputRef: Ref<HTMLTextAreaElement>;
  /** With what the page shows as the message is sent: the copilot reads it for that turn. */
  onSend: (message: string, context: JsonObject) => void;
  status: ComposerStatus;
}

export const CopilotComposer = ({
  addon,
  draft = "",
  inputRef,
  onSend,
  status,
}: CopilotComposerProps) => {
  const context = usePageContext();
  const visitor = useIsVisitor();
  const [value, setValue] = useState(draft);
  const off = status.kind === "off";
  const hint = visitor ? "Ask about these records…" : "Ask about your workspace…";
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
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <InputGroup data-disabled={off} className="rounded-[12px] border-border bg-background">
        <InputGroupTextarea
          ref={inputRef}
          aria-label="Message the copilot"
          autoFocus
          value={value}
          disabled={off}
          placeholder={off ? status.reason : hint}
          rows={1}
          onChange={(event) => {
            setValue(event.target.value);
          }}
          onKeyDown={onKeyDown}
          className="max-h-48 min-h-11 px-3 disabled:cursor-not-allowed"
        />
        <InputGroupAddon align="block-end" className="pr-2">
          {addon}
          <ContextChip context={context} />
          {status.kind === "running" ? (
            <InputGroupButton
              size="icon-sm"
              variant="secondary"
              aria-label={status.stopping ? "Stopping" : "Stop"}
              className="ml-auto size-7 rounded-md touch:size-9"
              loading={status.stopping}
              onClick={() => {
                status.onStop();
              }}
            >
              <SquareIcon className="size-3 fill-current" />
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              size="icon-sm"
              variant="default"
              aria-label="Send"
              className="ml-auto size-7 rounded-md touch:size-9"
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
