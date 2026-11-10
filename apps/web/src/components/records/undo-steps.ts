/** A write's activity entries: what one `activity.undo` call takes back, all or none. */
export type UndoStep = readonly string[];

export type UndoDirection = "redo" | "undo";

/** Oldest first; the newest is undone or redone first. */
export interface UndoSteps {
  redo: readonly UndoStep[];
  undo: readonly UndoStep[];
}

export const NO_UNDO_STEPS: UndoSteps = { redo: [], undo: [] };

export const MAX_UNDO_STEPS = 100;

const push = (stack: readonly UndoStep[], step: UndoStep) =>
  [...stack, step].slice(-MAX_UNDO_STEPS);

const withStack = (steps: UndoSteps, direction: UndoDirection, stack: readonly UndoStep[]) =>
  direction === "undo" ? { ...steps, undo: stack } : { ...steps, redo: stack };

/** A new write is undoable, and ends what could be redone. A write that logged nothing isn't. */
export const wrote = (steps: UndoSteps, step: UndoStep): UndoSteps =>
  step.length === 0 ? steps : { redo: [], undo: push(steps.undo, step) };

/** `step` leaves its stack as it's undone or redone (one named by a toast may be anywhere in it). */
export const took = (steps: UndoSteps, direction: UndoDirection, step: UndoStep): UndoSteps =>
  withStack(
    steps,
    direction,
    steps[direction].filter((kept) => kept !== step),
  );

/**
 * What an undo logged goes on the redo stack, and what a redo logged back on the undo stack:
 * `activity.undo` of an undo's own entries redoes it.
 */
export const undid = (steps: UndoSteps, direction: UndoDirection, logged: UndoStep): UndoSteps => {
  const other = direction === "undo" ? "redo" : "undo";
  return logged.length === 0 ? steps : withStack(steps, other, push(steps[other], logged));
};
