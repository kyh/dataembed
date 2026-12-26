"use client";

import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { useHost, useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@repo/ui/components/input-group";
import { ArrowUpIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";

const DEFAULT_PLACEHOLDER = "Ask anything";

/**
 * The `ask` node: a box whose question, or a prompt picked under it, opens a new copilot thread
 * beside the page with it in the box. Nothing is sent until the viewer sends it there.
 */
export const SpecAsk = ({ node }: { node: UiNodeOf<"ask"> }) => {
  const { askCopilot } = useHost();
  const mayAsk = useMayCall(["threads", "start"]);
  const [question, setQuestion] = useState("");
  const placeholder = node.placeholder ?? DEFAULT_PLACEHOLDER;
  const asked = question.trim();

  const ask = () => {
    if (asked !== "") {
      askCopilot(asked);
      setQuestion("");
    }
  };

  if (!mayAsk) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          ask();
        }}
      >
        <InputGroup className="h-11 rounded-xl bg-card">
          <InputGroupAddon>
            <SparklesIcon />
          </InputGroupAddon>
          <InputGroupInput
            value={question}
            maxLength={2000}
            placeholder={placeholder}
            aria-label={placeholder}
            onChange={(event) => {
              setQuestion(event.target.value);
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-sm"
              variant="default"
              aria-label="Ask the copilot"
              disabled={asked === ""}
              onClick={ask}
            >
              <ArrowUpIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </form>
      {node.prompts === undefined || node.prompts.length === 0 ? null : (
        <div className="flex flex-wrap gap-1.5">
          {node.prompts.map((prompt) => (
            <Button
              key={prompt}
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => {
                askCopilot(prompt);
              }}
            >
              {prompt}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
};
