"use client";

import { useEffect, useState } from "react";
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
  if (reported !== value) {
    // Cleared or replaced from outside ("Clear filters"): show that.
    setReported(value);
    setText(value);
  }
  const debounced = useDebouncedValue(text, 300);

  useEffect(() => {
    // Only once typing has settled, so a clear from outside isn't undone by the lagging value.
    if (debounced === text && debounced !== value) {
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
