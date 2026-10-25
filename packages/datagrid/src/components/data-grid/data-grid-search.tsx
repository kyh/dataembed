"use client";

import { Subscribe } from "@tanstack/react-table";
import type { RowData, Table } from "@tanstack/react-table";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import * as React from "react";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";

import { useDebouncedCallback } from "../../hooks/use-debounced-callback";
import type { DataGridFeatures } from "../../lib/data-grid-features";

const SEARCH_DEBOUNCE_MS = 150;

interface DataGridSearchProps<TData extends RowData> {
  table: Table<DataGridFeatures, TData>;
}

/** Keeps a button press from moving focus out of the search input. */
const keepInputFocus = (event: React.PointerEvent<HTMLButtonElement>) => {
  if (event.button === 0 && event.pointerType === "mouse") {
    event.preventDefault();
  }
};

interface SearchPanelProps<TData extends RowData> extends DataGridSearchProps<TData> {
  matchCount: number;
  matchIndex: number;
  searchQuery: string;
}

const SearchPanel = <TData extends RowData>({
  matchCount,
  matchIndex,
  searchQuery,
  table,
}: SearchPanelProps<TData>) => {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const isComposingRef = React.useRef(false);
  const [hasQuery, setHasQuery] = React.useState(searchQuery.length > 0);
  const search = useDebouncedCallback(
    (query: string) => table.setSearchQuery(query),
    SEARCH_DEBOUNCE_MS,
  );

  React.useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const onQueryChange = React.useCallback(
    (query: string) => {
      setHasQuery(query.length > 0);
      search(query);
    },
    [search],
  );

  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        table.closeSearch();
      } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        if (event.shiftKey) {
          table.goToPrevSearchMatch();
        } else {
          table.goToNextSearchMatch();
        }
      }
    },
    [table],
  );

  let status = "Type to search";
  if (matchCount > 0) {
    status = `${matchIndex + 1} of ${matchCount}`;
  } else if (hasQuery) {
    status = "No results";
  }

  return (
    <search
      data-slot="data-grid-search"
      className="absolute inset-e-4 top-4 z-50 flex animate-in flex-col gap-2 rounded-lg border bg-background p-2 shadow-lg fade-in-0 slide-in-from-top-2"
    >
      <div className="flex items-center gap-2">
        <Input
          aria-label="Find in table"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="Find in table..."
          className="w-64"
          ref={inputRef}
          defaultValue={searchQuery}
          onChange={(event) => {
            if (!isComposingRef.current) {
              onQueryChange(event.target.value);
            }
          }}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={(event) => {
            isComposingRef.current = false;
            onQueryChange(event.currentTarget.value);
          }}
          onKeyDown={onKeyDown}
        />
        <div className="flex items-center gap-1">
          <Button
            aria-label="Previous match"
            variant="ghost"
            size="icon-sm"
            disabled={matchCount === 0}
            onClick={() => table.goToPrevSearchMatch()}
            onPointerDown={keepInputFocus}
          >
            <ChevronUpIcon />
          </Button>
          <Button
            aria-label="Next match"
            variant="ghost"
            size="icon-sm"
            disabled={matchCount === 0}
            onClick={() => table.goToNextSearchMatch()}
            onPointerDown={keepInputFocus}
          >
            <ChevronDownIcon />
          </Button>
          <Button
            aria-label="Close search"
            variant="ghost"
            size="icon-sm"
            onClick={() => table.closeSearch()}
          >
            <XIcon />
          </Button>
        </div>
      </div>
      <output className="text-xs whitespace-nowrap text-muted-foreground">{status}</output>
    </search>
  );
};

/** Find-in-grid (Ctrl/Cmd+F) over the loaded rows; Enter / Shift+Enter step through matches. */
export const DataGridSearch = <TData extends RowData>({ table }: DataGridSearchProps<TData>) => (
  <Subscribe
    source={table.store}
    selector={(state) => ({
      matchCount: table.getSearchMatches().length,
      matchIndex: state.searchMatchIndex,
      searchOpen: state.searchOpen,
      searchQuery: state.searchQuery,
    })}
  >
    {({ matchCount, matchIndex, searchOpen, searchQuery }) =>
      searchOpen ? (
        <SearchPanel
          table={table}
          matchCount={matchCount}
          matchIndex={matchIndex}
          searchQuery={searchQuery}
        />
      ) : null
    }
  </Subscribe>
);
