"use client";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { HistoryIcon } from "lucide-react";
import { useState } from "react";

import { TimeAgo } from "#/components/app/time-ago.tsx";
import { RowButton } from "#/components/layout/row-button.tsx";

import type { SqlHistoryEntry } from "./use-sql-history.ts";
import { MAX_SQL_HISTORY } from "./use-sql-history.ts";

interface SqlHistoryMenuProps {
  history: readonly SqlHistoryEntry[];
  onOpen: (entry: SqlHistoryEntry) => void;
  sources: readonly Pick<DataSource, "id" | "name">[];
}

/** The last statements this browser ran here, newest first: open one into the editor. */
export const SqlHistoryMenu = ({ history, onOpen, sources }: SqlHistoryMenuProps) => {
  const [open, setOpen] = useState(false);

  const nameOf = (id: string) =>
    sources.find((source) => source.id === id)?.name ?? "A removed source";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" />}>
        <HistoryIcon data-icon="inline-start" />
        History
      </PopoverTrigger>
      <PopoverContent align="start" padding="sm" className="w-96 gap-2">
        <p className="px-2 pt-1 text-xs font-medium text-muted-foreground">
          The last {MAX_SQL_HISTORY} queries you ran, in this browser
        </p>
        {history.length === 0 ? (
          <p className="px-2 py-1.5 text-muted-foreground">Nothing yet: what you run shows here.</p>
        ) : (
          <ul className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
            {history.map((entry) => (
              <li
                key={`${entry.ranAt}:${entry.dataSource}:${entry.sql}`}
                className="rounded-md hover:bg-muted"
              >
                <RowButton
                  className="w-full"
                  onClick={() => {
                    setOpen(false);
                    onOpen(entry);
                  }}
                >
                  <span className="line-clamp-2 w-full font-mono text-xs break-all whitespace-pre-wrap">
                    {entry.sql}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {nameOf(entry.dataSource)} · <TimeAgo value={entry.ranAt} />
                  </span>
                </RowButton>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
};
