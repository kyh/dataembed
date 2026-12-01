"use client";

import { formatCount, pluralize } from "@repo/contract/text";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@repo/ui/components/sheet";
import { cn } from "cn";

import { TimeAgo } from "#/components/app/time-ago.tsx";

import type { SqlLogEntry } from "./use-sql-log.ts";

const OUTCOMES: Record<SqlLogEntry["outcome"], string> = {
  failed: "Failed",
  ran: "Ran",
  stopped: "Stopped",
};

const VIA: Record<SqlLogEntry["via"], string> = {
  execute: "Write",
  explain: "Explain",
  query: "Read",
};

const outcomeOf = ({ outcome, rows }: SqlLogEntry) =>
  outcome === "ran" && rows !== null
    ? `${OUTCOMES.ran} · ${pluralize(rows, "row")}`
    : OUTCOMES[outcome];

/**
 * Every call this console sent this session, newest first, with its time and outcome. What the
 * object pages read runs SQL the server compiles from your fields, which never reaches the browser.
 */
export const SqlLogSheet = ({
  log,
  onClear,
  onOpenChange,
  open,
}: {
  log: readonly SqlLogEntry[];
  onClear: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => (
  <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent side="right" className="w-full gap-0 sm:max-w-lg">
      <SheetHeader>
        <SheetTitle>Query log</SheetTitle>
        <SheetDescription>
          What this console sent in this tab, this session. Object pages’ reads are compiled on the
          server and aren’t listed.
        </SheetDescription>
      </SheetHeader>
      <div className="flex justify-end px-4 pb-2">
        <Button size="sm" variant="ghost" disabled={log.length === 0} onClick={onClear}>
          Clear
        </Button>
      </div>
      {log.length === 0 ? (
        <p className="px-4 text-sm text-muted-foreground">Nothing yet: what you run shows here.</p>
      ) : (
        <ol aria-label="Sent" className="flex min-h-0 flex-1 flex-col divide-y overflow-y-auto">
          {log.map((entry) => (
            <li key={`${entry.at}:${entry.sql}`} className="flex flex-col gap-1 px-4 py-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="outline">{VIA[entry.via]}</Badge>
                <span>{entry.dataSource}</span>
                <span className="tabular-nums">{formatCount(entry.durationMs)} ms</span>
                <span className={cn(entry.outcome === "failed" && "text-destructive")}>
                  {outcomeOf(entry)}
                </span>
                <TimeAgo value={entry.at} className="ms-auto" />
              </div>
              <pre className="line-clamp-4 font-mono text-xs break-all whitespace-pre-wrap">
                {entry.sql}
              </pre>
            </li>
          ))}
        </ol>
      )}
    </SheetContent>
  </Sheet>
);
