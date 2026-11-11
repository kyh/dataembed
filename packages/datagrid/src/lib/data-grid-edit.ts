import type { JsonValue } from "@repo/contract/crm/value-schema";

import { getIsSameCell } from "./data-grid-layout";
import type { CellPosition, CellUpdate, NavigationDirection } from "./data-grid-types";

/**
 * A grid cell's edit session as data: its states, how it ends, what it refuses, and the keys that
 * end an editor. `dataGridCellEditingFeature` holds the session and applies these transitions;
 * the cell variants parse their own input and report it as a draft, so nothing here knows one
 * variant from another.
 */

/** How an edit opened: on the stored value (Enter, F2, a click), or by typing a character. */
export type EditSeed =
  | { readonly kind: "typed"; readonly char: string }
  | { readonly kind: "value" };

/**
 * What the person changed: nothing yet, the value the editor would write, or text that reads as
 * no value, which a commit drops with `problem` as an error notice.
 */
export type EditDraft =
  | { readonly kind: "none" }
  | { readonly kind: "value"; readonly value: JsonValue }
  | { readonly kind: "unreadable"; readonly problem: string };

export interface EditSession {
  readonly cell: CellPosition;
  readonly draft: EditDraft;
  /** A new object each session, so its identity tells one session from the next. */
  readonly seed: EditSeed;
}

export type EditMove = Extract<NavigationDirection, "down" | "shift+tab" | "tab">;

/**
 * How an edit ends. `commit` writes the draft, if any, then moves; `pick` writes its value now (a
 * select option, a calendar day, a plugin's commit); `cancel` writes nothing. Multi-select is the
 * exception: it writes each toggle with `cell.setValue`, so its session never holds a draft.
 */
export type EditEnd =
  | { readonly kind: "cancel" }
  | { readonly kind: "commit"; readonly move?: EditMove }
  | { readonly kind: "pick"; readonly value: JsonValue };

export type EditRefusal =
  | "already-editing"
  | "no-editor"
  | "not-editing"
  | "other-cell"
  | "read-only";

export type EditOutcome =
  | { readonly kind: "cancelled" }
  /** `written` is null when there was no draft, an unreadable one, or the cell already held it. */
  | { readonly kind: "committed"; readonly written: CellUpdate | null }
  | { readonly kind: "drafted" }
  | { readonly kind: "refused"; readonly reason: EditRefusal }
  | { readonly kind: "started" };

/** A cell's part in focus. The edited cell is always the focused one. */
export type CellFocus =
  | { readonly kind: "editing"; readonly seed: EditSeed }
  | { readonly kind: "focused" }
  | { readonly kind: "none" };

export const VALUE_SEED: EditSeed = { kind: "value" };
export const COMMIT: EditEnd = { kind: "commit" };
export const CANCEL: EditEnd = { kind: "cancel" };

export const NO_DRAFT: EditDraft = { kind: "none" };

const COMMIT_DOWN: EditEnd = { kind: "commit", move: "down" };

/** What Enter does in an editor: commit, commit and move down, or commit with Ctrl/Cmd. */
export type EditorEnter = "commit" | "commit-down" | "mod-commit";

type EditKeyEvent = Pick<KeyboardEvent, "ctrlKey" | "isComposing" | "key" | "metaKey" | "shiftKey">;

/**
 * Tab / Shift+Tab commit and move to the next / previous cell. Popover editors handle only this
 * key themselves: the rest belong to their inputs and to the popover.
 */
export const getEditEndForTab = (
  event: Pick<KeyboardEvent, "isComposing" | "key" | "shiftKey">,
): EditEnd | null =>
  event.key === "Tab" && !event.isComposing
    ? { kind: "commit", move: event.shiftKey ? "shift+tab" : "tab" }
    : null;

const getEditEndForEnter = (event: EditKeyEvent, enter: EditorEnter): EditEnd | null => {
  switch (enter) {
    case "commit": {
      return COMMIT;
    }
    case "commit-down": {
      return COMMIT_DOWN;
    }
    case "mod-commit": {
      return event.ctrlKey || event.metaKey ? COMMIT : null;
    }
    default: {
      return enter satisfies never;
    }
  }
};

/**
 * The end an editor's key asks for: Escape cancels, Tab / Shift+Tab commit and move, Enter as the
 * editor says. Nothing while an IME composes, whose Enter and Escape belong to the composition.
 * Callers pass `event.nativeEvent`.
 */
export const getEditEndForKey = (event: EditKeyEvent, enter: EditorEnter): EditEnd | null => {
  if (event.isComposing) {
    return null;
  }
  switch (event.key) {
    case "Escape": {
      return CANCEL;
    }
    case "Enter": {
      return getEditEndForEnter(event, enter);
    }
    default: {
      return getEditEndForTab(event);
    }
  }
};

/** A Base UI popover's close reason: Escape cancels, any other close commits. */
export const getEditEndForClose = (reason: string): EditEnd =>
  reason === "escape-key" ? CANCEL : COMMIT;

/** Same kind, and for an edit the same session (seed identity). */
export const getIsSameCellFocus = (a: CellFocus, b: CellFocus): boolean =>
  a.kind === "editing" ? b.kind === "editing" && a.seed === b.seed : a.kind === b.kind;

/** Whether a cell can open an editor. For data-grid-features.ts only. */
export type EditAccess = "editable" | "no-editor" | "read-only";

/**
 * What a caller asks of the session. For data-grid-features.ts only. A cell-scoped call names
 * its cell; a table-scoped end (`cell: null`) ends whichever session is open.
 */
export type EditEvent =
  | {
      readonly access: EditAccess;
      readonly cell: CellPosition;
      readonly kind: "start";
      readonly seed: EditSeed;
    }
  | { readonly cell: CellPosition; readonly draft: EditDraft; readonly kind: "draft" }
  | { readonly cell: CellPosition | null; readonly end: EditEnd; readonly kind: "end" };

/** What the feature applies. For data-grid-features.ts only. */
export type EditStep =
  | { readonly kind: "cancel" }
  | { readonly kind: "commit"; readonly move: EditMove | null; readonly write: CellUpdate | null }
  /** A commit of text that reads as no value: it writes nothing and says `problem`. */
  | { readonly kind: "drop"; readonly move: EditMove | null; readonly problem: string }
  | { readonly kind: "draft"; readonly session: EditSession }
  | { readonly kind: "open"; readonly session: EditSession }
  | { readonly kind: "refuse"; readonly reason: EditRefusal };

const CANCEL_STEP: EditStep = { kind: "cancel" };

const refuse = (reason: EditRefusal): EditStep => ({ kind: "refuse", reason });

type SessionTarget =
  | { readonly ok: false; readonly reason: EditRefusal }
  | { readonly ok: true; readonly session: EditSession };

const getSessionTarget = (
  session: EditSession | null,
  cell: CellPosition | null,
): SessionTarget => {
  if (!session) {
    return { ok: false, reason: "not-editing" };
  }
  if (cell && !getIsSameCell(session.cell, cell)) {
    return { ok: false, reason: "other-cell" };
  }
  return { ok: true, session };
};

const getEndStep = (session: EditSession, end: EditEnd): EditStep => {
  switch (end.kind) {
    case "cancel": {
      return CANCEL_STEP;
    }
    case "commit": {
      const { draft } = session;
      const move = end.move ?? null;
      if (draft.kind === "unreadable") {
        return { kind: "drop", move, problem: draft.problem };
      }
      return {
        kind: "commit",
        move,
        write: draft.kind === "value" ? { ...session.cell, value: draft.value } : null,
      };
    }
    case "pick": {
      return { kind: "commit", move: null, write: { ...session.cell, value: end.value } };
    }
    default: {
      return end satisfies never;
    }
  }
};

/**
 * The session's one transition function: who may open, which calls are refused, and what an end
 * writes (a pick, else the draft, else nothing). For data-grid-features.ts only, and tested
 * through the feature.
 */
export const transitionEdit = (session: EditSession | null, event: EditEvent): EditStep => {
  switch (event.kind) {
    case "start": {
      if (event.access !== "editable") {
        return refuse(event.access);
      }
      if (getIsSameCell(session?.cell, event.cell)) {
        return refuse("already-editing");
      }
      return {
        kind: "open",
        session: { cell: event.cell, draft: NO_DRAFT, seed: { ...event.seed } },
      };
    }
    case "draft": {
      const target = getSessionTarget(session, event.cell);
      return target.ok
        ? { kind: "draft", session: { ...target.session, draft: event.draft } }
        : refuse(target.reason);
    }
    case "end": {
      const target = getSessionTarget(session, event.cell);
      return target.ok ? getEndStep(target.session, event.end) : refuse(target.reason);
    }
    default: {
      return event satisfies never;
    }
  }
};
