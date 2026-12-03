"use client";

import { useBufferedValue } from "@repo/datagrid/hooks/use-buffered-value";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@repo/ui/components/input-group";
import { SearchIcon, XIcon } from "lucide-react";

const SEARCH_PAUSE_MS = 300;

interface SearchBoxProps {
  onChange: (value: string) => void;
  placeholder: string;
  value: string;
}

/**
 * A controlled search field that reports typing once it pauses (the server does the searching);
 * clearing it reports at once.
 */
export const SearchBox = ({ onChange, placeholder, value }: SearchBoxProps) => {
  const text = useBufferedValue(value, onChange, SEARCH_PAUSE_MS);

  return (
    <InputGroup className="h-7.5 w-48 touch:h-(--field-height) max-sm:w-full md:w-56">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        className="h-full text-(length:--ui-text) md:text-(length:--ui-text)"
        value={text.value}
        maxLength={200}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => {
          text.input(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && text.value !== "") {
            event.preventDefault();
            text.commit("");
          }
        }}
      />
      {text.value === "" ? null : (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label="Clear search"
            onClick={() => {
              text.commit("");
            }}
          >
            <XIcon />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
};
