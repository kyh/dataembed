"use client";

import { useState } from "react";
import { SearchIcon, XIcon } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@repo/ui/components/input-group";

import { useDebouncedCallback } from "@repo/datagrid/hooks/use-debounced-callback";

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
  const report = useDebouncedCallback(onChange, 300);

  const change = (next: string) => {
    setText(next);
    report(next);
  };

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
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && text !== "") {
            event.preventDefault();
            change("");
          }
        }}
      />
      {text === "" ? null : (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => change("")}>
            <XIcon />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
};
