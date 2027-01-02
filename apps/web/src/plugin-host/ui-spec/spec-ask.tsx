"use client";

import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { useHost } from "@repo/plugin-sdk/app";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@repo/ui/components/input-group";
import { cn } from "cn";
import { ArrowUpIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";

import { TextButton } from "#/components/app/text-button.tsx";

import { useSplitPart } from "./spec-split.tsx";

const DEFAULT_PLACEHOLDER = "Ask anything";

const AskBox = ({ placeholder }: { placeholder: string }) => {
  const { askCopilot } = useHost();
  const [question, setQuestion] = useState("");
  const asked = question.trim();

  const ask = () => {
    if (asked !== "") {
      askCopilot(asked);
      setQuestion("");
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        ask();
      }}
    >
      <InputGroup variant="prominent">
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
  );
};

/**
 * The `ask` node: prompts, or without any a box to type in. The one picked or typed opens a new
 * copilot thread in the chat bar with it in the box. Nothing is sent until the viewer sends it there.
 */
export const SpecAsk = ({ node }: { node: UiNodeOf<"ask"> }) => {
  const { askCopilot } = useHost();
  const aside = useSplitPart() === "aside";
  const placeholder = node.placeholder ?? DEFAULT_PLACEHOLDER;

  return node.prompts === undefined || node.prompts.length === 0 ? (
    <AskBox placeholder={placeholder} />
  ) : (
    <div className={cn("flex flex-col items-start gap-1.5", aside && "@max-2xl:order-last")}>
      <p className="text-sm text-muted-foreground">{placeholder}</p>
      {node.prompts.map((prompt) => (
        <TextButton
          key={prompt}
          variant="prompt"
          onClick={() => {
            askCopilot(prompt);
          }}
        >
          {prompt}
        </TextButton>
      ))}
    </div>
  );
};
