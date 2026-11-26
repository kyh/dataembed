"use client";

import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { noop } from "@tanstack/react-query";
import { cn } from "cn";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";

const COPIED_MS = 1500;

/** Copies `value`; the icon turns into a check for a moment. */
export const CopyButton = ({
  className,
  label,
  value,
}: {
  className?: string;
  /** What is copied, for screen readers ("Copy the token"). */
  label: string;
  value: string;
}) => {
  const [copied, setCopied] = useState(false);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the timer that turns the check back into the copy icon, dropped if the button goes first
  useEffect(() => {
    if (!copied) {
      return noop;
    }

    const timer = setTimeout(() => {
      setCopied(false);
    }, COPIED_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it instead.");
    }
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={copied ? "Copied" : label}
      className={className}
      onClick={() => {
        void copy();
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
};

/**
 * A block of code to paste somewhere else, with a copy button. The button sits beside the code,
 * not over it, so the end of a long line scrolls into view instead of under the button.
 */
export const CodeSnippet = ({
  className,
  code,
  label,
}: {
  className?: string;
  code: string;
  /** Names the snippet for the copy button ("Copy the Claude Code command"). */
  label: string;
}) => (
  <div className={cn("flex min-w-0 items-start gap-1 rounded-md border bg-muted/50", className)}>
    <pre className="min-w-0 flex-1 overflow-x-auto py-2.5 pr-2 pl-3 font-mono text-xs leading-relaxed">
      <code>{code}</code>
    </pre>
    <CopyButton label={label} value={code} className="mt-1.5 mr-1.5 shrink-0" />
  </div>
);
