"use client";

import { useEffect, useRef, useState } from "react";
import { SearchIcon, XIcon } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@repo/ui/components/input-group";

import { useDebouncedValue } from "@/hooks/use-debounced-value";

interface SearchBoxProps {
  onChange: (value: string) => void;
  placeholder: string;
  value: string;
}

/** A search field that reports its text after typing pauses (the server does the searching). */
export const SearchBox = ({ onChange, placeholder, value }: SearchBoxProps) => {
  const [text, setText] = useState(value);
  const [reported, setReported] = useState(value);
  // The last text this box reported. The parent echoes it back as `value`, possibly in a later,
  // low-priority render — after more keystrokes; adopting that echo would drop them.
  const lastReportedRef = useRef(value);
  if (reported !== value) {
    setReported(value);
    // oxlint-disable-next-line react/refs -- compared, never rendered: it only tells an echo of this box's own report from a change made outside
    if (value !== lastReportedRef.current) {
      // Cleared or replaced from outside ("Clear filters"): show that.
      setText(value);
    }
  }
  const debounced = useDebouncedValue(text, 300);

  useEffect(() => {
    // Only once typing has settled, so a clear from outside isn't undone by the lagging value.
    if (debounced === text && debounced !== value) {
      lastReportedRef.current = debounced;
      onChange(debounced);
    }
  }, [debounced, onChange, text, value]);

  return (
    <InputGroup className="h-8 w-48 md:w-56">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        value={text}
        maxLength={200}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && text !== "") {
            event.preventDefault();
            setText("");
          }
        }}
      />
      {text === "" ? null : (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => setText("")}>
            <XIcon />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
};
