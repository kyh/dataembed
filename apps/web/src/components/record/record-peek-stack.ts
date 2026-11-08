/**
 * The records the peek sheet holds (`record-peek.tsx`), last on top. Opening one from the page
 * starts over with it; opening one from inside the sheet pushes it, or, when it is in the stack
 * already, goes back to it. The stack keeps the last `MAX_PEEK_DEPTH`.
 */

/** A record as the peek names it: its object by slug, the way a record page's URL does. */
export interface PeekedRecord {
  object: string;
  recordId: string;
}

export const MAX_PEEK_DEPTH = 10;

export type PeekAction =
  | { from: "page" | "peek"; kind: "open"; record: PeekedRecord }
  /** Back one record; from the first, the sheet closes. */
  | { kind: "back" }
  /** Back to the record at `index` (a breadcrumb). */
  | { index: number; kind: "to" }
  | { kind: "close" };

export type PeekStack = readonly PeekedRecord[];

const isSame = (a: PeekedRecord, b: PeekedRecord) =>
  a.object === b.object && a.recordId === b.recordId;

export const peekStackReducer = (stack: PeekStack, action: PeekAction): PeekStack => {
  switch (action.kind) {
    case "open": {
      if (action.from === "page") {
        return [action.record];
      }
      const at = stack.findIndex((record) => isSame(record, action.record));
      return at === -1 ? [...stack, action.record].slice(-MAX_PEEK_DEPTH) : stack.slice(0, at + 1);
    }
    case "back": {
      return stack.slice(0, -1);
    }
    case "to": {
      return stack.slice(0, action.index + 1);
    }
    case "close": {
      return [];
    }
    default: {
      return action satisfies never;
    }
  }
};
