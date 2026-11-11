/**
 * Kanban's drag rules, private to kanban.tsx (the package serves ./components/* as .tsx only): one
 * drag at a time, and the drops still landing. A landing shows its card in the column it was
 * dropped on until `value` no longer holds the card where it was (`synced`) or the caller's write
 * settles (`settled`). Cards keep `value`'s order, so a drop only reports a move to another column.
 * An event the session doesn't take returns the very session, and no outcome.
 */

/** Column id → its items in order. An item's id is never a column's id. */
export type KanbanColumns<T> = Readonly<Record<string, readonly T[]>>;

export interface KanbanCardMove {
  readonly card: string;
  readonly from: string;
  readonly to: string;
}

export type KanbanDrag =
  | { readonly kind: "idle" }
  /** `over`: the column the card shows in while held. */
  | { readonly card: string; readonly kind: "holding"; readonly over: string };

export interface KanbanSession {
  readonly drag: KanbanDrag;
  /** Drops not settled yet, oldest first. */
  readonly landing: readonly KanbanCardMove[];
}

export const IDLE: KanbanSession = { drag: { kind: "idle" }, landing: [] };

export type KanbanEvent =
  | { readonly card: string; readonly type: "pick" }
  /** A column's id, or a card's. */
  | { readonly target: string; readonly type: "over" }
  /** What dnd-kit had under the card at the drop. */
  | { readonly target: string | null; readonly type: "drop" }
  | { readonly type: "cancel" }
  /** The promise the drop's report returned settled, or it returned none. */
  | { readonly move: KanbanCardMove; readonly type: "settled" }
  /** `value` changed. */
  | { readonly type: "synced" };

export type KanbanOutcome =
  | { readonly card: string; readonly column: string; readonly kind: "picked" }
  | { readonly card: string; readonly column: string; readonly kind: "over" }
  | { readonly kind: "moved"; readonly move: KanbanCardMove }
  | { readonly card: string; readonly column: string; readonly kind: "stayed" }
  | { readonly card: string; readonly kind: "gone" }
  | { readonly card: string; readonly kind: "cancelled" };

type Holding = Extract<KanbanDrag, { kind: "holding" }>;

interface KanbanStep {
  readonly outcome: KanbanOutcome | null;
  readonly session: KanbanSession;
}

export const itself = (id: string) => id;

/** The column `id` names, or the one holding the item it names. */
const columnOf = <T>(
  board: KanbanColumns<T>,
  idOf: (item: T) => string,
  id: string,
): string | null => {
  if (Object.hasOwn(board, id)) {
    return id;
  }
  for (const [column, items] of Object.entries(board)) {
    if (items.some((item) => idOf(item) === id)) {
      return column;
    }
  }
  return null;
};

/** The board with the card at the end of `to`; null when that moves nothing. */
const moved = <T>(
  board: KanbanColumns<T>,
  idOf: (item: T) => string,
  { card, from, to }: KanbanCardMove,
): KanbanColumns<T> | null => {
  const source = board[from];
  const target = board[to];
  const item = source?.find((candidate) => idOf(candidate) === card);
  if (from === to || source === undefined || target === undefined || item === undefined) {
    return null;
  }
  return {
    ...board,
    [from]: source.filter((candidate) => idOf(candidate) !== card),
    [to]: [...target, item],
  };
};

/**
 * `value` with the live landings applied in order, and those landings. A landing is live while its
 * card is in its `from` column on the board built so far.
 */
const landed = <T>(
  landing: readonly KanbanCardMove[],
  value: KanbanColumns<T>,
  idOf: (item: T) => string,
) => {
  let board = value;
  const live: KanbanCardMove[] = [];
  for (const move of landing) {
    const next = moved(board, idOf, move);
    if (next !== null) {
      board = next;
      live.push(move);
    }
  }
  return { board, live };
};

/** The board as it shows: `value` itself while idle with nothing landing. */
export const showKanban = <T>(
  session: KanbanSession,
  value: KanbanColumns<T>,
  idOf: (item: T) => string,
): KanbanColumns<T> => {
  const { board } = landed(session.landing, value, idOf);
  const { drag } = session;
  if (drag.kind === "idle") {
    return board;
  }
  const from = columnOf(board, idOf, drag.card);
  return (
    (from === null ? null : moved(board, idOf, { card: drag.card, from, to: drag.over })) ?? board
  );
};

/** Where a held card was dropped: on the drop's target, else in the column it showed in. */
const dropped = (
  session: KanbanSession,
  { card, over }: Holding,
  target: string | null,
  ids: KanbanColumns<string>,
): KanbanStep => {
  const idle: KanbanSession = { ...session, drag: IDLE.drag };
  const to =
    (target === null ? null : columnOf(showKanban(session, ids, itself), itself, target)) ?? over;
  const from = columnOf(landed(session.landing, ids, itself).board, itself, card);
  if (from === null) {
    return { outcome: { card, kind: "gone" }, session: idle };
  }
  if (from === to || !Object.hasOwn(ids, to)) {
    return { outcome: { card, column: from, kind: "stayed" }, session: idle };
  }
  const move: KanbanCardMove = { card, from, to };
  return {
    outcome: { kind: "moved", move },
    session: { drag: IDLE.drag, landing: [...session.landing, move] },
  };
};

export const stepKanban = (
  session: KanbanSession,
  event: KanbanEvent,
  ids: KanbanColumns<string>,
): KanbanStep => {
  const unchanged: KanbanStep = { outcome: null, session };
  const { drag } = session;
  switch (event.type) {
    case "pick": {
      if (drag.kind !== "idle" || Object.hasOwn(ids, event.card)) {
        return unchanged;
      }
      const column = columnOf(landed(session.landing, ids, itself).board, itself, event.card);
      return column === null
        ? unchanged
        : {
            outcome: { card: event.card, column, kind: "picked" },
            session: { ...session, drag: { card: event.card, kind: "holding", over: column } },
          };
    }
    case "over": {
      if (drag.kind === "idle") {
        return unchanged;
      }
      const column = columnOf(showKanban(session, ids, itself), itself, event.target);
      if (column === null) {
        return unchanged;
      }
      return {
        outcome: { card: drag.card, column, kind: "over" },
        session: column === drag.over ? session : { ...session, drag: { ...drag, over: column } },
      };
    }
    case "drop": {
      return drag.kind === "idle" ? unchanged : dropped(session, drag, event.target, ids);
    }
    case "cancel": {
      return drag.kind === "idle"
        ? unchanged
        : {
            outcome: { card: drag.card, kind: "cancelled" },
            session: { ...session, drag: IDLE.drag },
          };
    }
    case "settled": {
      // By reference, reading no board: a settle long after its drop can't prune a later landing.
      return session.landing.includes(event.move)
        ? {
            outcome: null,
            session: {
              ...session,
              landing: session.landing.filter((move) => move !== event.move),
            },
          }
        : unchanged;
    }
    case "synced": {
      const { live } = landed(session.landing, ids, itself);
      return live.length === session.landing.length
        ? unchanged
        : { outcome: null, session: { ...session, landing: live } };
    }
    default: {
      return event satisfies never;
    }
  }
};
