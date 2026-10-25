"use client";

import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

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
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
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

/** A block of code to paste somewhere else, with a copy button. */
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
  <div className={cn("relative min-w-0", className)}>
    <pre className="relative overflow-x-auto rounded-md border bg-muted/50 py-2.5 pr-10 pl-3 font-mono text-xs leading-relaxed">
      <code>{code}</code>
    </pre>
    <CopyButton
      label={label}
      value={code}
      className="absolute top-1.5 right-1.5 bg-muted/90 backdrop-blur-sm"
    />
  </div>
);
