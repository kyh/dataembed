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
}

/**
 * A search field that reports its text after typing pauses (the server does the searching). It
 * starts empty; remount it (a new `key`) to clear it from outside.
 */
export const SearchBox = ({ onChange, placeholder }: SearchBoxProps) => {
  const [text, setText] = useState("");
  const debounced = useDebouncedValue(text, 300);

  useEffect(() => {
    onChange(debounced);
  }, [debounced, onChange]);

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
