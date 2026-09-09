"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";
import { z } from "zod";

import type { DataGridCellProps, VerdictCellValue } from "../../lib/data-grid-types";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { cn } from "cn";

export { type VerdictCellValue } from "../../lib/data-grid-types";

const VERDICT_STYLES = {
  match: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  needs_review: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  no_match: "bg-red-500/15 text-red-700 dark:text-red-400",
  partial: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  unknown: "bg-muted text-muted-foreground",
} satisfies Record<VerdictCellValue["verdict"], string>;

const VERDICT_LABELS = {
  match: "Match",
  needs_review: "Review",
  no_match: "No match",
  partial: "Partial",
  unknown: "—",
} satisfies Record<VerdictCellValue["verdict"], string>;

const verdictCellValue: z.ZodType<VerdictCellValue> = z.object({
  description: z.string().nullable().optional(),
  // oxlint-disable-next-line promise/prefer-await-to-then -- zod's `.catch` is a parse fallback, not a promise
  evidence: z.string().nullable().catch(null),
  verdict: z.enum(["unknown", "match", "partial", "no_match", "needs_review"]),
});

/**
 * Read-only verdict chip for webset criteria columns. Click opens the
 * criterion's evidence quote in a popover.
 */
export const VerdictCell = <TData extends RowData>({ cell }: DataGridCellProps<TData>) => {
  const parsed = verdictCellValue.safeParse(cell.getValue());

  if (!parsed.success) {
    return <span className="text-muted-foreground block px-2 py-1.5 text-sm">—</span>;
  }

  const raw = parsed.data;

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
};
