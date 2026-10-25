"use client";

import { useId, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";

import type { ActionFormProps } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";

const MIN_QUERY_CHARS = 3;
const MAX_QUERY_CHARS = 2000;
const MAX_LIMIT = 100;

const TEXTAREA_CLASS =
  "min-h-24 w-full resize-y rounded-md border border-input bg-input/30 px-2.5 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

/** Empty → use the workspace default; otherwise a whole number in range, or null if invalid. */
const parseLimit = (text: string): number | null | undefined => {
  if (text.trim() === "") {
    return undefined;
  }
  const value = Number(text);
  return Number.isInteger(value) && value >= 1 && value <= MAX_LIMIT ? value : null;
};

/**
 * The Find records form: what to look for, in plain words, and optionally how many. Submits
 * `{ query, limit? }`; an empty limit lets the server apply the Max results setting.
 */
export const FindRecordsForm = ({ object, onCancel, onSubmit, submitting }: ActionFormProps) => {
  const queryId = useId();
  const limitId = useId();
  const [query, setQuery] = useState("");
  const [limitText, setLimitText] = useState("");

  const plural = object?.labelPlural.toLowerCase() ?? "records";
  const singular = object?.labelSingular.toLowerCase() ?? "record";
  const trimmed = query.trim();
  const limit = parseLimit(limitText);
  const canSubmit = trimmed.length >= MIN_QUERY_CHARS && limit !== null && !submitting;

  const submit = () => {
    if (canSubmit) {
      onSubmit(limit === undefined ? { query: trimmed } : { limit, query: trimmed });
    }
  };
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form className="flex flex-col gap-5" onSubmit={handleSubmit}>
      <Field>
        <FieldLabel htmlFor={queryId}>What should we find?</FieldLabel>
        <textarea
          id={queryId}
          className={TEXTAREA_CLASS}
          value={query}
          maxLength={MAX_QUERY_CHARS}
          placeholder="Series A fintech startups in Berlin with a public API"
          disabled={submitting}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          aria-describedby={`${queryId}-help`}
        />
        <FieldDescription id={`${queryId}-help`}>
          Describe the {plural} in plain words. We search the web, read each page, and create a{" "}
          {singular} for every page about one match, filling in the fields the page states. Websites
          already in {plural} are skipped.
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={limitId}>How many</FieldLabel>
        <Input
          id={limitId}
          className="w-32"
          inputMode="numeric"
          min={1}
          max={MAX_LIMIT}
          type="number"
          value={limitText}
          placeholder="Default"
          disabled={submitting}
          onChange={(event) => setLimitText(event.target.value)}
          aria-invalid={limit === null}
          aria-describedby={`${limitId}-help`}
        />
        <FieldDescription id={`${limitId}-help`}>
          Leave empty for the plugin&apos;s Max results setting, which also caps this number.
        </FieldDescription>
        {limit === null ? (
          <FieldError>Enter a whole number from 1 to {MAX_LIMIT}.</FieldError>
        ) : null}
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={!canSubmit} loading={submitting}>
          Find {plural}
        </Button>
      </div>
    </form>
  );
};
