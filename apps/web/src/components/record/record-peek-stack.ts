/**
 * The record peek (`record-peek.tsx`), always on the page it was last told of (`at`): closed;
 * open, with a record on top and the trail it was reached by (the breadcrumbs, oldest first); or
 * closing, still showing them while the sheet slides out. Opening from the page starts over;
 * opening from inside the sheet pushes, or goes back to a record already in the trail, so a record
 * shows once. It keeps the last `MAX_PEEK_DEPTH`. Another page closes it, so coming back never
 * finds it open. An action the state doesn't take returns the very state it was given.
 */

/** A record as the peek names it: its object by slug, the way a record page's URL does. */
export interface PeekedRecord {
  object: string;
  recordId: string;
}

export const MAX_PEEK_DEPTH = 10;

export type PeekState =
  | { at: string; kind: "closed" }
  | { at: string; kind: "open" | "closing"; top: PeekedRecord; trail: readonly PeekedRecord[] };

export type PeekAction =
  /** `from` stays explicit: page clicks can't reach a modal peek today, but a non-modal one would. */
  | { from: "page" | "peek"; kind: "open"; record: PeekedRecord }
  /** Back one record; from the first, the sheet closes. */
  | { kind: "back" }
  | { kind: "close" }
  /** The page is now `at`. */
  | { at: string; kind: "navigated" }
  /** The sheet finished sliding out. */
  | { kind: "exited" };

export const closedPeek = (at: string): PeekState => ({ at, kind: "closed" });

const isSame = (a: PeekedRecord, b: PeekedRecord) =>
  a.object === b.object && a.recordId === b.recordId;

export const peekReducer = (peek: PeekState, action: PeekAction): PeekState => {
  switch (action.kind) {
    case "open": {
      if (action.from === "page") {
        return { at: peek.at, kind: "open", top: action.record, trail: [] };
      }
      if (peek.kind !== "open" || isSame(peek.top, action.record)) {
        return peek;
      }
      const index = peek.trail.findIndex((record) => isSame(record, action.record));
      const trail =
        index === -1
          ? [...peek.trail, peek.top].slice(1 - MAX_PEEK_DEPTH)
          : peek.trail.slice(0, index);
      return { ...peek, top: action.record, trail };
    }
    case "back": {
      if (peek.kind !== "open") {
        return peek;
      }
      const previous = peek.trail.at(-1);
      return previous === undefined
        ? { ...peek, kind: "closing" }
        : { ...peek, top: previous, trail: peek.trail.slice(0, -1) };
    }
    case "close": {
      return peek.kind === "open" ? { ...peek, kind: "closing" } : peek;
    }
    case "navigated": {
      if (action.at === peek.at) {
        return peek;
      }
      // `at` follows in every state: the provider dispatches this while rendering until it matches.
      return peek.kind === "open"
        ? { ...peek, at: action.at, kind: "closing" }
        : { ...peek, at: action.at };
    }
    case "exited": {
      return peek.kind === "closing" ? closedPeek(peek.at) : peek;
    }
    default: {
      return action satisfies never;
    }
  }
};
