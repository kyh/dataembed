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

type UndoOutcome = { kind: "none" } | { kind: "taken"; logged: ActivityIds } | { kind: "failed" };

export const MAX_UNDO_STEPS = 100;

const NOTHING: ActivityIds = [];

const opposite = (direction: UndoDirection) =>
  (direction === "undo" ? "redo" : "undo") satisfies UndoDirection;

const loggedBy = async (answer: Promise<ActivityIds>) => {
  try {
    return await answer;
  } catch {
    return NOTHING;
  }
};

const takeBackOnce = async (step: UndoStep, takeBack: TakeBack) => {
  const entries = await step.logged;

  if (entries.length === 0) {
    return { kind: "none" } satisfies UndoOutcome;
  }

  try {
    return { kind: "taken", logged: await takeBack(entries) } satisfies UndoOutcome;
  } catch {
    return { kind: "failed" } satisfies UndoOutcome;
  }
};

const loggedOn = async (outcome: Promise<UndoOutcome>) => {
  const taken = await outcome;

  return taken.kind === "taken" ? taken.logged : NOTHING;
};

interface UndoSteps {
  take: (direction: UndoDirection, takeBack: TakeBack, step?: UndoStep) => Promise<UndoOutcome>;
  wrote: (answer: Promise<ActivityIds>) => UndoStep;
}

export const undoSteps = () => {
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

  const issue = (answer: Promise<ActivityIds>) => {
    const step = { logged: loggedBy(answer) };
    void dropIfNothingLogged(step);

    return step;
  };

  return {
    take: async (direction, takeBack, step = stacks[direction].at(-1)) => {
      if (step === undefined || !stacks[direction].includes(step)) {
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
  } satisfies UndoSteps;
};
