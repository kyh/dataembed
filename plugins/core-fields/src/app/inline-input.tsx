"use client";

import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { cn } from "cn";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { FieldEditorProps } from "@repo/plugin-sdk/contributions/field-type-app";

import { formatCurrency, formatNumber } from "./format";
import type { InputKind } from "./input-text";
import { toInputText, valueToCommit } from "./input-text";

/** The borderless surface every record-page editor shares. */
export const EDITOR_SURFACE =
  "w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:border-ring focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring/30";

/** A borderless input that saves on blur or Enter and reverts on Escape. */
const InlineInput = ({
  display,
  kind,
  label,
  multiline,
  onCommit,
  value,
}: {
  /** Formatted text shown while a number field isn't being edited ("$12,500,000.00"). */
  display: string;
  kind: InputKind;
  label: string;
  multiline: boolean;
  onCommit: (value: JsonValue) => void;
  value: JsonValue;
}) => {
  // A timestamp's text depends on the viewer's zone: leave it empty until hydrated.
  const hydrated = useIsHydrated();
  const initial = kind === "datetime-local" && !hydrated ? "" : toInputText(kind, value);
  const [text, setText] = useState(initial);
  const [focused, setFocused] = useState(false);
  const [baseline, setBaseline] = useState(initial);
  if (baseline !== initial) {
    // The saved value changed underneath (a save landed, or someone else edited): follow it.
    setBaseline(initial);
    setText(initial);
  }

  // Escape blurs to leave the field: the blur that follows must not save what was typed.
  const cancelled = useRef(false);
  const commit = (input: HTMLInputElement | HTMLTextAreaElement) => {
    const next = cancelled.current
      ? undefined
      : valueToCommit(kind, text, initial, input.validity.badInput);
    cancelled.current = false;
    if (next === undefined) {
      setText(initial);
      // A part-typed date reads as "": over an empty field no state changes to redraw it.
      input.value = initial;
    } else {
      onCommit(next);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      cancelled.current = true;
      event.currentTarget.blur();
    } else if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  return multiline ? (
    <textarea
      aria-label={label}
      className={cn(EDITOR_SURFACE, "field-sizing-content min-h-8 resize-none")}
      value={text}
      placeholder="Empty"
      onChange={(event) => setText(event.target.value)}
      onBlur={(event) => commit(event.currentTarget)}
      onKeyDown={onKeyDown}
    />
  ) : (
    // Numbers edit as text, not type="number": browsers report invalid number text as "", which
    // would read as "cleared". Unfocused, they show formatted ("$12,500,000.00").
    <input
      aria-label={label}
      type={kind === "number" ? "text" : kind}
      inputMode={kind === "number" ? "decimal" : undefined}
      className={cn(EDITOR_SURFACE, "h-8 placeholder:text-muted-foreground/60")}
      value={kind === "number" && !focused && display !== "" ? display : text}
      placeholder="Empty"
      onChange={(event) => setText(event.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        setFocused(false);
        commit(event.currentTarget);
      }}
      onKeyDown={onKeyDown}
    />
  );
};

/** One line of text of an HTML input type (text, email, tel, url, date, datetime-local). */
const lineEditorProps = (props: FieldEditorProps) => ({
  display: "",
  label: props.attribute.label,
  multiline: false,
  onCommit: props.onCommit,
  value: props.value,
});

export const TextEditor = (props: FieldEditorProps) => (
  <InlineInput {...lineEditorProps(props)} kind="text" />
);

export const EmailEditor = (props: FieldEditorProps) => (
  <InlineInput {...lineEditorProps(props)} kind="email" />
);

export const PhoneEditor = (props: FieldEditorProps) => (
  <InlineInput {...lineEditorProps(props)} kind="tel" />
);

export const UrlEditor = (props: FieldEditorProps) => (
  <InlineInput {...lineEditorProps(props)} kind="url" />
);

export const DateEditor = (props: FieldEditorProps) => (
  <InlineInput {...lineEditorProps(props)} kind="date" />
);

export const TimestampEditor = (props: FieldEditorProps) => (
  <InlineInput {...lineEditorProps(props)} kind="datetime-local" />
);

export const LongTextEditor = (props: FieldEditorProps) => (
  <InlineInput {...lineEditorProps(props)} kind="text" multiline />
);

export const JsonEditor = (props: FieldEditorProps) => (
  <InlineInput {...lineEditorProps(props)} kind="json" multiline />
);

const emptyOr = (value: JsonValue, text: () => string) =>
  value === null || value === "" ? "" : text();

/** A number (or rating): typed as text, shown with separators while not being edited. */
export const NumberEditor = (props: FieldEditorProps) => {
  const viewer = useIsHydrated();
  return (
    <InlineInput
      {...lineEditorProps(props)}
      display={emptyOr(props.value, () => formatNumber(props.attribute, props.value, { viewer }))}
      kind="number"
    />
  );
};

/** An amount: typed as a number, shown as money in the field's currency while not being edited. */
export const CurrencyEditor = (props: FieldEditorProps) => {
  const viewer = useIsHydrated();
  return (
    <InlineInput
      {...lineEditorProps(props)}
      display={emptyOr(props.value, () => formatCurrency(props.attribute, props.value, { viewer }))}
      kind="number"
    />
  );
};
