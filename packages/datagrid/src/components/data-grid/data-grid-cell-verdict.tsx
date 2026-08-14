"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import type { DataGridCellProps } from "../../lib/data-grid-types";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { cn } from "../ui/utils";

export type VerdictCellValue = {
  verdict: "unknown" | "match" | "partial" | "no_match" | "needs_review";
  evidence: string | null;
  description?: string | null;
};

const VERDICT_STYLES: Record<VerdictCellValue["verdict"], string> = {
  match: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  no_match: "bg-red-500/15 text-red-700 dark:text-red-400",
  partial: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  needs_review: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  unknown: "bg-muted text-muted-foreground",
};

const VERDICT_LABELS: Record<VerdictCellValue["verdict"], string> = {
  match: "Match",
  no_match: "No match",
  partial: "Partial",
  needs_review: "Review",
  unknown: "—",
};

const isVerdictValue = (value: unknown): value is VerdictCellValue =>
  typeof value === "object" &&
  value !== null &&
  "verdict" in value &&
  typeof (value as { verdict: unknown }).verdict === "string";

/**
 * Read-only verdict chip for webset criteria columns. Click opens the
 * criterion's evidence quote in a popover.
 */
export function VerdictCell<TData extends RowData>({ cell }: DataGridCellProps<TData>) {
  const raw: unknown = cell.getValue();

  if (!isVerdictValue(raw)) {
    return <span className="text-muted-foreground block px-2 py-1.5 text-sm">—</span>;
  }

  const chip = (
    <span
      className={cn(
        "inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-xs font-medium",
        VERDICT_STYLES[raw.verdict],
      )}
    >
      {VERDICT_LABELS[raw.verdict]}
    </span>
  );

  if (!raw.evidence && !raw.description) {
    return <span className="block px-2 py-1">{chip}</span>;
  }

  return (
    <Popover>
      <PopoverTrigger
        className="block cursor-pointer px-2 py-1 text-left"
        onClick={(event: React.MouseEvent) => event.stopPropagation()}
      >
        {chip}
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-2 text-sm">
        {raw.description ? (
          <p className="text-muted-foreground text-xs">{raw.description}</p>
        ) : null}
        {raw.evidence ? (
          <blockquote className="border-l-2 pl-2 italic">“{raw.evidence}”</blockquote>
        ) : (
          <p className="text-muted-foreground text-xs">No evidence recorded.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
