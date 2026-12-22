import type { JsonValue } from "@repo/contract/value/value-schema";

import { getIsModifierPressed } from "./data-grid-dom.ts";
import { getIsSameCell } from "./data-grid-layout.ts";
import type { CellPosition, CellUpdate, NavigationDirection } from "./data-grid-types.ts";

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
 * select option, a calendar day, a plugin's commit); `cancel` writes nothing.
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
export const getEditEndForTab = (event: Pick<KeyboardEvent, "isComposing" | "key" | "shiftKey">) =>
  (event.key === "Tab" && !event.isComposing
    ? { kind: "commit", move: event.shiftKey ? "shift+tab" : "tab" }
    : null) satisfies EditEnd | null;

const getEditEndForEnter = (event: EditKeyEvent, enter: EditorEnter) => {
  switch (enter) {
    case "commit": {
      return COMMIT;
    }

    case "commit-down": {
      return COMMIT_DOWN;
    }

    case "mod-commit": {
      return getIsModifierPressed(event) ? COMMIT : null;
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
export const getEditEndForKey = (event: EditKeyEvent, enter: EditorEnter) => {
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
export const getEditEndForClose = (reason: string) => (reason === "escape-key" ? CANCEL : COMMIT);

/** Same kind, and for an edit the same session (seed identity). */
export const getIsSameCellFocus = (a: CellFocus, b: CellFocus) =>
  a.kind === "editing" ? b.kind === "editing" && a.seed === b.seed : a.kind === b.kind;

/** Whether a cell can open an editor. For the cell editing feature only. */
export type EditAccess = "editable" | "no-editor" | "read-only";

/**
 * What a caller asks of the session. For the cell editing feature only. A cell-scoped call names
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

/** What the feature applies. For the cell editing feature only. */
export type EditStep =
  | { readonly kind: "cancel" }
  | { readonly kind: "commit"; readonly move: EditMove | null; readonly write: CellUpdate | null }
  | { readonly kind: "drop"; readonly move: EditMove | null; readonly problem: string }
  | { readonly kind: "draft"; readonly session: EditSession }
  | { readonly kind: "open"; readonly session: EditSession }
  | { readonly kind: "refuse"; readonly reason: EditRefusal };

const CANCEL_STEP: EditStep = { kind: "cancel" };

const refuse = (reason: EditRefusal) => ({ kind: "refuse", reason }) satisfies EditStep;

type SessionTarget =
  | { readonly ok: false; readonly reason: EditRefusal }
  | { readonly ok: true; readonly session: EditSession };

const getSessionTarget = (session: EditSession | null, cell: CellPosition | null) => {
  if (!session) {
    return { ok: false, reason: "not-editing" } satisfies SessionTarget;
  }

  if (cell && !getIsSameCell(session.cell, cell)) {
    return { ok: false, reason: "other-cell" } satisfies SessionTarget;
  }

  return { ok: true, session } satisfies SessionTarget;
};

const getEndStep = (session: EditSession, end: EditEnd) => {
  switch (end.kind) {
    case "cancel": {
      return CANCEL_STEP;
    }

    case "commit": {
      const { draft } = session;
      const move = end.move ?? null;

      if (draft.kind === "unreadable") {
        return { kind: "drop", move, problem: draft.problem } satisfies EditStep;
      }

      return {
        kind: "commit",
        move,
        write: draft.kind === "value" ? { ...session.cell, value: draft.value } : null,
      } satisfies EditStep;
    }

    case "pick": {
      return {
        kind: "commit",
        move: null,
        write: { ...session.cell, value: end.value },
      } satisfies EditStep;
    }

    default: {
      return end satisfies never;
    }
  }
};

/**
 * The session's one transition function: who may open, which calls are refused, and what an end
 * writes (a pick, else the draft, else nothing). For the cell editing feature only, and tested
 * through the feature.
 */
export const transitionEdit = (session: EditSession | null, event: EditEvent) => {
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
      } satisfies EditStep;
    }

    case "draft": {
      const target = getSessionTarget(session, event.cell);

      return (
        target.ok
          ? { kind: "draft", session: { ...target.session, draft: event.draft } }
          : refuse(target.reason)
      ) satisfies EditStep;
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
