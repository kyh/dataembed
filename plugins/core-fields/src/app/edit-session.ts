import type { z } from "zod";
import {
  formatDateToString,
  formatTimeOfDay,
  getIsSameCellValue,
  getNumberCellValue,
} from "@repo/datagrid/lib/data-grid-values";

import type { Attribute, CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonFromText, jsonText, valueRefusalText, valueText } from "@repo/contract/crm/value-text";
import type { FieldSaveResult } from "@repo/plugin-sdk/contributions/panels";

import { SERVER_BINDINGS } from "../values";
import type { FormatValue } from "./format";
import { formatCurrency, formatNumber } from "./format";
import { jsonCodec } from "./grid";

/** The field types edited as text in a record's fields. */
export type InputKind = Extract<
  CoreAttributeType,
  | "currency"
  | "date"
  | "email"
  | "json"
  | "long_text"
  | "number"
  | "phone"
  | "rating"
  | "text"
  | "timestamp"
  | "url"
>;

export type InputElement =
  | {
      readonly element: "input";
      readonly inputMode?: "decimal";
      readonly type: "date" | "datetime-local" | "email" | "tel" | "text" | "url";
    }
  | { readonly element: "textarea" };

export interface EditField {
  readonly attribute: Attribute;
  readonly kind: InputKind;
  /** The saved value: it may change under a draft, which keeps its text. */
  readonly value: JsonValue;
  /** Hydrated: the viewer's locale and zone apply. */
  readonly viewer: boolean;
}

export interface Saving {
  readonly from: string;
  readonly kind: "saving";
  readonly text: string;
  readonly value: JsonValue;
}

/**
 * One inline edit. `focused` is in the field and untouched, so it follows the saved value;
 * `awaiting` is the save it came back to before that save answered, whose refusal still lands.
 * `from` is the saved text when the first keystroke landed.
 */
export type EditSession =
  | { readonly kind: "viewing" }
  | { readonly awaiting: Saving | null; readonly kind: "focused" }
  | { readonly from: string; readonly kind: "editing"; readonly text: string }
  | {
      readonly from: string;
      readonly kind: "invalid";
      readonly reason: string;
      readonly text: string;
    }
  | Saving;

/**
 * `badInput`: a part-typed date reads as "", exactly as a cleared one does, and only the input's
 * validity flag tells them apart. `leave` is a blur or Enter; `discard` is Escape or a notice's
 * button.
 */
export type EditAction =
  | { readonly kind: "focus" }
  | { readonly badInput: boolean; readonly kind: "type"; readonly text: string }
  | { readonly badInput: boolean; readonly kind: "leave" }
  | { readonly badInput: boolean; readonly kind: "discard" }
  | { readonly kind: "settled"; readonly result: FieldSaveResult; readonly save: Saving };

export type Notice =
  | { readonly kind: "none" }
  | { readonly kind: "invalid"; readonly reason: string }
  | { readonly kind: "changed" };

export const VIEWING: EditSession = { kind: "viewing" };
const FOCUSED: EditSession = { awaiting: null, kind: "focused" };
const NO_NOTICE: Notice = { kind: "none" };

interface Kind {
  readonly display?: FormatValue;
  /** Never given blank text. Undefined: the text isn't a value of this kind. */
  readonly fromText: (text: string) => JsonValue | undefined;
  readonly input: InputElement;
  /** Whether `value` is what `text` already shows. Default: its text is `text`. */
  readonly same?: (text: string, value: JsonValue) => boolean;
  readonly toText: (value: JsonValue, viewer: boolean) => string;
  /** Why text that isn't a value can't save, where the rule has no words for it. */
  readonly unreadable?: string;
}

const toLocalDateTimeText = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return `${formatDateToString(date)}T${formatTimeOfDay(date)}`;
};

const asText = (value: JsonValue) => valueText(value);
const trimmed = (text: string) => text.trim();
const LINE: InputElement = { element: "input", type: "text" };
const AREA: InputElement = { element: "textarea" };
// Numbers edit as text, not type="number": browsers report invalid number text as "", which
// would read as "cleared".
const DECIMAL: InputElement = { element: "input", inputMode: "decimal", type: "text" };

// A number more precise than a double stays text, which the record service keeps as typed.
const numberKind = (display: FormatValue): Kind => ({
  display,
  fromText: (text) => getNumberCellValue(text.trim()) ?? undefined,
  input: DECIMAL,
  same: (text, value) => getIsSameCellValue(text, value, "number"),
  toText: asText,
});

const KINDS: Record<InputKind, Kind> = {
  currency: numberKind(formatCurrency),
  date: {
    fromText: trimmed,
    input: { element: "input", type: "date" },
    toText: (value) => valueText(value).slice(0, 10),
  },
  email: { fromText: trimmed, input: { element: "input", type: "email" }, toText: asText },
  json: {
    fromText: jsonFromText,
    input: AREA,
    toText: (value) => jsonText(value, 2),
    unreadable: jsonCodec.expected.example,
  },
  long_text: { fromText: (text) => text, input: AREA, toText: asText },
  number: numberKind(formatNumber),
  phone: { fromText: trimmed, input: { element: "input", type: "tel" }, toText: asText },
  rating: numberKind(formatNumber),
  text: { fromText: (text) => text, input: LINE, toText: asText },
  timestamp: {
    fromText: (text) => {
      // No offset in the text: `Date` reads it as the viewer's local time.
      const date = new Date(text.trim());
      return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
    },
    input: { element: "input", type: "datetime-local" },
    // Its text depends on the viewer's zone: empty until hydrated.
    toText: (value, viewer) => {
      const text = valueText(value);
      return viewer && text !== "" ? toLocalDateTimeText(text) : "";
    },
  },
  url: { fromText: trimmed, input: { element: "input", type: "url" }, toText: asText },
};

export const inputOf = (kind: InputKind): InputElement => KINDS[kind].input;

const savedText = ({ kind, value, viewer }: EditField) => KINDS[kind].toText(value, viewer);

const isEmpty = (value: JsonValue) => value === null || value === "";

const holds = (field: EditField, text: string, value: JsonValue) => {
  const kind = KINDS[field.kind];
  if (value === null) {
    return text === "";
  }
  return kind.same ? kind.same(text, value) : kind.toText(value, field.viewer) === text;
};

type Decision =
  | { readonly kind: "keep" }
  | { readonly kind: "invalid"; readonly reason: string }
  | { readonly kind: "commit"; readonly value: JsonValue };

const KEEP: Decision = { kind: "keep" };

const firstIssue = (rule: z.ZodType, value: JsonValue) =>
  rule.safeParse(value).error?.issues[0]?.message;

const decide = (field: EditField, from: string, text: string, badInput: boolean): Decision => {
  const { label, config } = field.attribute;
  const kind = KINDS[field.kind];
  if (badInput) {
    return { kind: "invalid", reason: valueRefusalText(label, "finish the date or clear it") };
  }
  if (text === from) {
    return KEEP;
  }
  const value = text.trim() === "" ? null : kind.fromText(text);
  // The record service's own rule, so a value it would refuse never saves.
  const rule = SERVER_BINDINGS[field.kind].value(config);
  if (value === undefined) {
    const reason = firstIssue(rule, text.trim()) ?? kind.unreadable;
    return { kind: "invalid", reason: valueRefusalText(label, reason) };
  }
  if (holds(field, from, value) || holds(field, savedText(field), value)) {
    return KEEP;
  }
  if (value === null) {
    return { kind: "commit", value };
  }
  const issue = firstIssue(rule, value);
  return issue === undefined
    ? { kind: "commit", value }
    : { kind: "invalid", reason: valueRefusalText(label, issue) };
};

/** What a draft becomes when it leaves the field: kept, flagged, or saving. */
const left = (field: EditField, from: string, text: string, badInput: boolean): EditSession => {
  const decision = decide(field, from, text, badInput);
  switch (decision.kind) {
    case "keep": {
      return VIEWING;
    }
    case "invalid": {
      return { from, kind: "invalid", reason: decision.reason, text };
    }
    case "commit": {
      return { from, kind: "saving", text, value: decision.value };
    }
    default: {
      return decision satisfies never;
    }
  }
};

/** Text typed back to where it started is no edit of the person's: the field follows again. */
const drafted = (from: string, text: string): EditSession =>
  text === from ? FOCUSED : { from, kind: "editing", text };

const onFocus = (session: EditSession): EditSession => {
  switch (session.kind) {
    case "viewing": {
      return FOCUSED;
    }
    case "saving": {
      return { awaiting: session, kind: "focused" };
    }
    default: {
      return session;
    }
  }
};

/** A keystroke always starts a draft, even one that came before the focus did (pre-hydration). */
const onType = (
  session: EditSession,
  text: string,
  badInput: boolean,
  field: EditField,
): EditSession => {
  switch (session.kind) {
    case "editing": {
      return drafted(session.from, text);
    }
    case "invalid": {
      const decision = decide(field, session.from, text, badInput);
      return decision.kind === "invalid"
        ? { ...session, reason: decision.reason, text }
        : drafted(session.from, text);
    }
    case "viewing":
    case "focused":
    case "saving": {
      return drafted(savedText(field), text);
    }
    default: {
      return session satisfies never;
    }
  }
};

/**
 * Invalid decides again: a part-typed date then cleared reads "" both times, so no keystroke
 * reached it. An untouched field hands back the save it was awaiting.
 */
const onLeave = (session: EditSession, badInput: boolean, field: EditField): EditSession => {
  switch (session.kind) {
    case "focused": {
      return badInput ? left(field, savedText(field), "", true) : (session.awaiting ?? VIEWING);
    }
    case "editing":
    case "invalid": {
      return left(field, session.from, session.text, badInput);
    }
    case "viewing":
    case "saving": {
      return session;
    }
    default: {
      return session satisfies never;
    }
  }
};

/** A part-typed but untouched field stays focused: the adapter clears what the input holds. */
const onDiscard = (session: EditSession, badInput: boolean): EditSession => {
  switch (session.kind) {
    case "editing":
    case "invalid": {
      return FOCUSED;
    }
    case "focused": {
      return badInput ? session : (session.awaiting ?? VIEWING);
    }
    case "viewing":
    case "saving": {
      return session;
    }
    default: {
      return session satisfies never;
    }
  }
};

/**
 * Only the save this session is, or is awaiting, answers it; any other has been left behind. A
 * refusal brings back the text it tried, whether the person is still in the field or not.
 */
const onSettled = (session: EditSession, save: Saving, result: FieldSaveResult): EditSession => {
  const awaiting = session.kind === "focused" && session.awaiting === save;
  if (session !== save && !awaiting) {
    return session;
  }
  if (result.kind === "refused") {
    return { from: save.from, kind: "invalid", reason: result.reason, text: save.text };
  }
  return awaiting ? FOCUSED : VIEWING;
};

export const step = (session: EditSession, action: EditAction, field: EditField): EditSession => {
  switch (action.kind) {
    case "focus": {
      return onFocus(session);
    }
    case "type": {
      return onType(session, action.text, action.badInput, field);
    }
    case "leave": {
      return onLeave(session, action.badInput, field);
    }
    case "discard": {
      return onDiscard(session, action.badInput);
    }
    case "settled": {
      return onSettled(session, action.save, action.result);
    }
    default: {
      return action satisfies never;
    }
  }
};

export interface EditView {
  readonly notice: Notice;
  readonly text: string;
}

export const viewOf = (session: EditSession, field: EditField): EditView => {
  const saved = savedText(field);
  switch (session.kind) {
    case "viewing": {
      const { display } = KINDS[field.kind];
      const text =
        display && !isEmpty(field.value)
          ? display(field.attribute, field.value, { viewer: field.viewer })
          : saved;
      return { notice: NO_NOTICE, text };
    }
    case "focused": {
      return { notice: NO_NOTICE, text: saved };
    }
    case "editing": {
      const changed = saved !== session.from && saved !== session.text;
      return { notice: changed ? { kind: "changed" } : NO_NOTICE, text: session.text };
    }
    case "invalid": {
      return { notice: { kind: "invalid", reason: session.reason }, text: session.text };
    }
    case "saving": {
      return { notice: NO_NOTICE, text: session.text };
    }
    default: {
      return session satisfies never;
    }
  }
};
