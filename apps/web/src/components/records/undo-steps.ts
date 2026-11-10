/** A write's activity entries: what one `activity.undo` call takes back, all or none. */
export type ActivityIds = readonly string[];

export type UndoDirection = "redo" | "undo";

/**
 * A write, or an undo or redo, on its stack from the moment it's issued: undo takes the latest
 * change on screen even while it's saving, and an answer arriving later reorders nothing.
 */
export interface UndoStep {
  /** What it logged, once it answered; nothing if it failed. */
  readonly logged: Promise<ActivityIds>;
}

/** `activity.undo`: takes entries back and answers what doing so logged. */
export type TakeBack = (entries: ActivityIds) => Promise<ActivityIds>;

export type UndoOutcome =
  /** No step, or the step's own write failed or logged nothing: nothing to take back. */
  | { kind: "none" }
  | { kind: "taken"; logged: ActivityIds }
  /** `activity.undo` failed, and its error toast says why: the step leaves both stacks. */
  | { kind: "failed" };

export const MAX_UNDO_STEPS = 100;

const NOTHING: ActivityIds = [];

const opposite = (direction: UndoDirection): UndoDirection =>
  direction === "undo" ? "redo" : "undo";

/** A failed write or undo is the mutation's own error toast; here it just logged nothing. */
const loggedBy = async (answer: Promise<ActivityIds>): Promise<ActivityIds> => {
  try {
    return await answer;
  } catch {
    return NOTHING;
  }
};

const takeBackOnce = async (step: UndoStep, takeBack: TakeBack): Promise<UndoOutcome> => {
  const entries = await step.logged;
  if (entries.length === 0) {
    return { kind: "none" };
  }
  try {
    return { kind: "taken", logged: await takeBack(entries) };
  } catch {
    return { kind: "failed" };
  }
};

/** What taking a step back logged: the step that undoes that again. */
const loggedOn = async (outcome: Promise<UndoOutcome>): Promise<ActivityIds> => {
  const taken = await outcome;
  return taken.kind === "taken" ? taken.logged : NOTHING;
};

/** The grid's undo and redo stacks, oldest first, for one table. */
export interface UndoSteps {
  /**
   * Takes `step` back (a toast's, wherever it is), or else the latest of `direction`'s stack,
   * once its own write has answered. What taking it back logs goes on the opposite stack as
   * it's issued: `activity.undo` of an undo's own entries redoes it.
   */
  take: (direction: UndoDirection, takeBack: TakeBack, step?: UndoStep) => Promise<UndoOutcome>;
  /** A write, as it's issued: undone first, and the end of what could be redone. */
  wrote: (answer: Promise<ActivityIds>) => UndoStep;
}

export const undoSteps = (): UndoSteps => {
  let stacks: Readonly<Record<UndoDirection, readonly UndoStep[]>> = { redo: [], undo: [] };

  const push = (direction: UndoDirection, step: UndoStep) => {
    stacks = { ...stacks, [direction]: [...stacks[direction], step].slice(-MAX_UNDO_STEPS) };
  };
  const drop = (step: UndoStep) => {
    stacks = {
      redo: stacks.redo.filter((kept) => kept !== step),
      undo: stacks.undo.filter((kept) => kept !== step),
    };
  };
  const dropIfNothingLogged = async (step: UndoStep) => {
    const logged = await step.logged;
    if (logged.length === 0) {
      drop(step);
    }
  };
  const issue = (answer: Promise<ActivityIds>): UndoStep => {
    const step = { logged: loggedBy(answer) };
    void dropIfNothingLogged(step);
    return step;
  };

  return {
    take: async (direction, takeBack, step = stacks[direction].at(-1)) => {
      if (step === undefined) {
        return { kind: "none" };
      }
      drop(step);
      const outcome = takeBackOnce(step, takeBack);
      push(opposite(direction), issue(loggedOn(outcome)));
      return await outcome;
    },
    wrote: (answer) => {
      const step = issue(answer);
      stacks = { ...stacks, redo: [] };
      push("undo", step);
      return step;
    },
  };
};
