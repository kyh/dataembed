"use client";

import { useState } from "react";
import { XIcon } from "lucide-react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/ui/components/command";
import { Spinner } from "@repo/ui/components/spinner";
import { useDebouncedValue } from "@repo/ui/hooks/use-debounced-value";

import { orpc } from "@/orpc/client";

interface RecordPickerProps {
  /** Clears the reference; omit when the value can't be cleared. */
  onClear?: () => void;
  onSelect: (recordId: string, label: string) => void;
  selectedId: string | null;
  /** The object whose records are offered (id or slug). */
  targetObject: string;
  targetLabel: string;
}

/** Search-as-you-type list of an object's records by label, for reference fields. */
export const RecordPicker = ({
  onClear,
  onSelect,
  selectedId,
  targetObject,
  targetLabel,
}: RecordPickerProps) => {
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 200);
  const results = useQuery({
    ...orpc.records.search.queryOptions({
      input: { limit: 20, object: targetObject, query: debounced },
    }),
    placeholderData: keepPreviousData,
  });

  return (
    <Command shouldFilter={false} className="w-72">
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={`Search ${targetLabel.toLowerCase()}…`}
      />
      <CommandList>
        {results.isPending ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : (
          <CommandEmpty>
            {results.isError ? results.error.message : `No ${targetLabel.toLowerCase()} found.`}
          </CommandEmpty>
        )}
        {selectedId !== null && onClear ? (
          <CommandGroup>
            <CommandItem value="__clear__" onSelect={onClear} className="text-muted-foreground">
              <XIcon />
              Clear
            </CommandItem>
          </CommandGroup>
        ) : null}
        <CommandGroup>
          {(results.data?.results ?? []).map((result) => (
            <CommandItem
              key={result.id}
              value={result.id}
              data-checked={result.id === selectedId}
              onSelect={() => onSelect(result.id, result.label)}
            >
              <span className="truncate">{result.label}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
};
