"use client";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { cn } from "cn";
import { diffLines } from "diff";
import { CheckIcon, SparklesIcon, XIcon } from "lucide-react";
import { useState } from "react";

import type { SqlAiEdit, SqlEditTarget } from "./sql-ai-edit.ts";

const TITLES = { edit: "Edit with AI", fix: "Fix with AI" } as const;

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

/**
 * The proposal line by line: what goes struck through, what comes in, what stays. Accept turns
 * off once the text it would replace has changed.
 */
export const SqlDiff = ({
  applies,
  onAccept,
  onReject,
  proposal,
}: {
  applies: boolean;
  onAccept: () => void;
  onReject: () => void;
  proposal: Extract<SqlAiEdit, { kind: "proposed" }>;
}) => {
  const changes = diffLines(proposal.target.text, proposal.after);

  return (
    <section
      aria-label="Proposed change"
      className="flex flex-col gap-2 rounded-md border border-primary/30 bg-primary/5 p-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <SparklesIcon className="size-4 text-primary" aria-hidden />
        <span className="text-sm font-medium">{TITLES[proposal.via]}</span>
        {applies ? null : (
          <span className="text-xs text-muted-foreground">
            The SQL changed since this was asked. Ask again.
          </span>
        )}
        <div className="ms-auto flex gap-2">
          <Button size="sm" disabled={!applies} onClick={onAccept}>
            <CheckIcon data-icon="inline-start" />
            Accept
          </Button>
          <Button size="sm" variant="secondary" onClick={onReject}>
            <XIcon data-icon="inline-start" />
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
