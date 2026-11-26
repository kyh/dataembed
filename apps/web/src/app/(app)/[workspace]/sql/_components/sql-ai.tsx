"use client";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { cn } from "cn";
import { diffLines } from "diff";
import { CheckIcon, SparklesIcon, XIcon } from "lucide-react";
import { useState } from "react";

/** An edit the model proposed: what it replaces, from `from` to `to` in the tab's text. */
export interface SqlProposal {
  after: string;
  before: string;
  from: number;
  title: string;
  to: number;
}

/** What the next request edits: the selection, or the whole tab. */
export interface SqlEditTarget {
  from: number;
  text: string;
  to: number;
  whole: boolean;
}

const placeholderOf = ({ text, whole }: SqlEditTarget) => {
  if (!whole) {
    return "How should the selection change?";
  }

  return text.trim() === "" ? "Describe the query to write" : "How should the tab's SQL change?";
};

const MARKS = { added: "+ ", kept: "  ", removed: "- " } as const;

const markedLines = (value: string, mark: keyof typeof MARKS) =>
  value
    .replace(/\n$/u, "")
    .split("\n")
    .map((line) => `${MARKS[mark]}${line}`)
    .join("\n");

const markOf = ({ added, removed }: { added: boolean; removed: boolean }) => {
  if (added) {
    return "added";
  }

  return removed ? "removed" : "kept";
};

export const AiPrompt = ({
  busy,
  onCancel,
  onSubmit,
  target,
}: {
  busy: boolean;
  onCancel: () => void;
  onSubmit: (instruction: string) => void;
  target: SqlEditTarget;
}) => {
  const [instruction, setInstruction] = useState("");
  const trimmed = instruction.trim();

  return (
    <form
      className="flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-2 py-1.5"
      onSubmit={(event) => {
        event.preventDefault();

        if (trimmed !== "") {
          onSubmit(trimmed);
        }
      }}
    >
      <SparklesIcon className="size-4 text-primary" aria-hidden />
      <Input
        autoFocus
        aria-label="What to change"
        className="h-8 min-w-48 flex-1"
        disabled={busy}
        placeholder={placeholderOf(target)}
        value={instruction}
        onChange={(event) => {
          setInstruction(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
      />
      <Button type="submit" size="sm" disabled={trimmed === ""} loading={busy}>
        Generate
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
};

/** The proposal line by line: what goes struck through, what comes in, what stays. */
export const SqlDiff = ({
  onAccept,
  onReject,
  proposal,
}: {
  onAccept: () => void;
  onReject: () => void;
  proposal: SqlProposal;
}) => {
  const changes = diffLines(proposal.before, proposal.after);

  return (
    <section
      aria-label="Proposed change"
      className="flex flex-col gap-2 rounded-md border border-primary/30 bg-primary/5 p-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <SparklesIcon className="size-4 text-primary" aria-hidden />
        <span className="text-sm font-medium">{proposal.title}</span>
        <div className="ms-auto flex gap-2">
          <Button size="sm" onClick={onAccept}>
            <CheckIcon />
            Accept
          </Button>
          <Button size="sm" variant="outline" onClick={onReject}>
            <XIcon />
            Reject
          </Button>
        </div>
      </div>
      <pre className="max-h-60 overflow-auto rounded bg-background font-mono text-xs">
        {changes.map((change, index) => (
          <span
            key={index}
            className={cn(
              "block px-2 whitespace-pre-wrap",
              change.added && "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
              change.removed && "bg-destructive/10 text-destructive line-through",
            )}
          >
            {markedLines(change.value, markOf(change))}
          </span>
        ))}
      </pre>
    </section>
  );
};
