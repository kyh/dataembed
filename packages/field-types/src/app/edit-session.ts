import type { Field, FieldType } from "@repo/contract/field/field-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import {
  jsonFromText,
  jsonText,
  valueRefusalText,
  valueText,
} from "@repo/contract/value/value-text";
import {
  formatDateToString,
  formatTimeOfDay,
  getIsSameCellValue,
  getNumberCellValue,
} from "@repo/datagrid/lib/data-grid-values";
import type { FieldSaveResult } from "@repo/plugin-sdk/contributions/panels";
import type { z } from "zod";

import { SERVER_BINDINGS } from "../values.ts";
import type { FormatValue } from "./format.ts";
import { formatCurrency, formatNumber } from "./format.ts";
import { jsonCodec } from "./grid.ts";

/** The field types edited as text in a record's fields. */
export type InputKind = Extract<
  FieldType,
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
  readonly field: Field;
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
 * `awaiting` is the save it came back to before that save answered, whose refusal still lands unless
 * a draft typed since stands. `from` is the saved text when the first keystroke landed.
 */
export type EditSession =
  | { readonly kind: "viewing" }
  | { readonly awaiting: Saving | null; readonly kind: "focused" }
  | {
      readonly awaiting: Saving | null;
      readonly from: string;
      readonly kind: "editing";
      readonly text: string;
    }
  | {
      readonly awaiting: Saving | null;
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
  readonly fromText: (text: string) => JsonValue | undefined;
  readonly input: InputElement;
  readonly same?: (text: string, value: JsonValue) => boolean;
  readonly toText: (value: JsonValue, viewer: boolean) => string;
  readonly unreadable?: string;
}

const toLocalDateTimeText = (iso: string) => {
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
const DECIMAL: InputElement = { element: "input", inputMode: "decimal", type: "text" };

const numberKind = (display: FormatValue) =>
  ({
    display,
    fromText: (text) => getNumberCellValue(text.trim()) ?? undefined,
    input: DECIMAL,
    same: (text, value) => getIsSameCellValue(text, value, "number"),
    toText: asText,
  }) satisfies Kind;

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
      const date = new Date(text.trim());

      return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
    },
    input: { element: "input", type: "datetime-local" },
    toText: (value, viewer) => {
      const text = valueText(value);

      return viewer && text !== "" ? toLocalDateTimeText(text) : "";
    },
  },
  url: { fromText: trimmed, input: { element: "input", type: "url" }, toText: asText },
};

export const inputOf = (kind: InputKind) => KINDS[kind].input;

const savedText = ({ kind, value, viewer }: EditField) => KINDS[kind].toText(value, viewer);

const isEmpty = (value: JsonValue) => value === null || value === "";

const holds = (edit: EditField, text: string, value: JsonValue) => {
  const kind = KINDS[edit.kind];

  if (value === null) {
    return text === "";
  }

  return kind.same ? kind.same(text, value) : kind.toText(value, edit.viewer) === text;
};

type Decision =
  | { readonly kind: "keep" }
  | { readonly kind: "invalid"; readonly reason: string }
  | { readonly kind: "commit"; readonly value: JsonValue };

const KEEP: Decision = { kind: "keep" };

const firstIssue = (rule: z.ZodType, value: JsonValue) =>
  rule.safeParse(value).error?.issues[0]?.message;

const decide = (edit: EditField, from: string, text: string, badInput: boolean) => {
  const { label, config } = edit.field;
  const kind = KINDS[edit.kind];

  if (badInput) {
    return {
      kind: "invalid",
      reason: valueRefusalText(label, "finish the date or clear it"),
    } satisfies Decision;
  }

  if (text === from) {
    return KEEP;
  }

  const value = text.trim() === "" ? null : kind.fromText(text);
  const rule = SERVER_BINDINGS[edit.kind].value(config);

  if (value === undefined) {
    const reason = firstIssue(rule, text.trim()) ?? kind.unreadable;

    return { kind: "invalid", reason: valueRefusalText(label, reason) } satisfies Decision;
  }

  if (holds(edit, from, value) || holds(edit, savedText(edit), value)) {
    return KEEP;
  }

  if (value === null) {
    return { kind: "commit", value } satisfies Decision;
  }

  const issue = firstIssue(rule, value);

  return (
    issue === undefined
      ? { kind: "commit", value }
      : { kind: "invalid", reason: valueRefusalText(label, issue) }
  ) satisfies Decision;
};

interface Draft {
  readonly awaiting: Saving | null;
  readonly from: string;
  readonly text: string;
}

const left = (edit: EditField, { awaiting, from, text }: Draft, badInput: boolean) => {
  const decision = decide(edit, from, text, badInput);

  switch (decision.kind) {
    case "keep": {
      return awaiting ?? VIEWING;
    }

    case "invalid": {
      return {
        awaiting,
        from,
        kind: "invalid",
        reason: decision.reason,
        text,
      } satisfies EditSession;
    }

    case "commit": {
      return { from, kind: "saving", text, value: decision.value } satisfies EditSession;
    }

    default: {
      return decision satisfies never;
    }
  }
};

const drafted = ({ awaiting, from, text }: Draft) =>
  (text === from
    ? { awaiting, kind: "focused" }
    : { awaiting, from, kind: "editing", text }) satisfies EditSession;

const onFocus = (session: EditSession) => {
  switch (session.kind) {
    case "viewing": {
      return FOCUSED;
    }

    case "saving": {
      return { awaiting: session, kind: "focused" } satisfies EditSession;
    }

    default: {
      return session;
    }
  }
};

const onType = (session: EditSession, text: string, badInput: boolean, edit: EditField) => {
  switch (session.kind) {
    case "editing": {
      return drafted({ ...session, text });
    }

    case "invalid": {
      const decision = decide(edit, session.from, text, badInput);

      return decision.kind === "invalid"
        ? { ...session, reason: decision.reason, text }
        : drafted({ ...session, text });
    }

    case "viewing": {
      return drafted({ awaiting: null, from: savedText(edit), text });
    }

    case "focused": {
      return drafted({ awaiting: session.awaiting, from: savedText(edit), text });
    }

    case "saving": {
      return drafted({ awaiting: session, from: savedText(edit), text });
    }

    default: {
      return session satisfies never;
    }
  }
};

const onLeave = (session: EditSession, badInput: boolean, edit: EditField) => {
  switch (session.kind) {
    case "focused": {
      return badInput
        ? left(edit, { awaiting: session.awaiting, from: savedText(edit), text: "" }, true)
        : (session.awaiting ?? VIEWING);
    }

    case "editing":
    case "invalid": {
      return left(edit, session, badInput);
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

const onDiscard = (session: EditSession, badInput: boolean) => {
  switch (session.kind) {
    case "editing":
    case "invalid": {
      return { awaiting: session.awaiting, kind: "focused" } satisfies EditSession;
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

const onSettled = (session: EditSession, save: Saving, result: FieldSaveResult) => {
  const awaiting = "awaiting" in session && session.awaiting === save;

  if (session !== save && !awaiting) {
    return session;
  }

  if (session.kind === "editing" || session.kind === "invalid") {
    return {
      ...session,
      awaiting: null,
      from: result.kind === "refused" ? save.from : session.from,
    } satisfies EditSession;
  }

  if (result.kind === "refused") {
    return {
      awaiting: null,
      from: save.from,
      kind: "invalid",
      reason: result.reason,
      text: save.text,
    } satisfies EditSession;
  }

  return awaiting ? FOCUSED : VIEWING;
};

export const step = (session: EditSession, action: EditAction, edit: EditField) => {
  switch (action.kind) {
    case "focus": {
      return onFocus(session);
    }

    case "type": {
      return onType(session, action.text, action.badInput, edit);
    }

    case "leave": {
      return onLeave(session, action.badInput, edit);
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

interface EditView {
  readonly notice: Notice;
  readonly text: string;
}

export const viewOf = (session: EditSession, edit: EditField) => {
  const saved = savedText(edit);

  switch (session.kind) {
    case "viewing": {
      const { display } = KINDS[edit.kind];

      const text =
        display && !isEmpty(edit.value)
          ? display(edit.field, edit.value, { viewer: edit.viewer })
          : saved;

      return { notice: NO_NOTICE, text };
    }

    case "focused": {
      return { notice: NO_NOTICE, text: saved };
    }

    case "editing": {
      const changed = saved !== session.from && saved !== session.text;

      return {
        notice: changed ? { kind: "changed" } : NO_NOTICE,
        text: session.text,
      } satisfies EditView;
    }

    case "invalid": {
      return {
        notice: { kind: "invalid", reason: session.reason },
        text: session.text,
      } satisfies EditView;
    }

    case "saving": {
      return { notice: NO_NOTICE, text: session.text };
    }

    default: {
      return session satisfies never;
    }
  }
};
