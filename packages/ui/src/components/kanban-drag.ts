/** Column id → its items in order. An item's id is never a column's id. */
export type KanbanColumns<T> = Readonly<Record<string, readonly T[]>>;

export interface KanbanCardMove {
  readonly card: string;
  readonly from: string;
  readonly to: string;
}

export type KanbanDrag =
  | { readonly kind: "idle" }
  | { readonly card: string; readonly kind: "holding"; readonly over: string };

export interface KanbanSession {
  readonly drag: KanbanDrag;
  /** Drops not settled yet, oldest first. */
  readonly landing: readonly KanbanCardMove[];
}

export const IDLE: KanbanSession = { drag: { kind: "idle" }, landing: [] };

export type KanbanEvent =
  | { readonly card: string; readonly type: "pick" }
  | { readonly target: string; readonly type: "over" }
  | { readonly target: string | null; readonly type: "drop" }
  | { readonly type: "cancel" }
  | { readonly move: KanbanCardMove; readonly type: "settled" }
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

const columnOf = <T>(board: KanbanColumns<T>, idOf: (item: T) => string, id: string) => {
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

const moved = <T>(
  board: KanbanColumns<T>,
  idOf: (item: T) => string,
  { card, from, to }: KanbanCardMove,
) => {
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
) => {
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

const dropped = (
  session: KanbanSession,
  { card, over }: Holding,
  target: string | null,
  ids: KanbanColumns<string>,
) => {
  const idle: KanbanSession = { ...session, drag: IDLE.drag };

  const to =
    (target === null ? null : columnOf(showKanban(session, ids, itself), itself, target)) ?? over;

  const from = columnOf(landed(session.landing, ids, itself).board, itself, card);

  if (from === null) {
    return { outcome: { card, kind: "gone" }, session: idle } satisfies KanbanStep;
  }

  if (from === to || !Object.hasOwn(ids, to)) {
    return { outcome: { card, column: from, kind: "stayed" }, session: idle } satisfies KanbanStep;
  }

  const move: KanbanCardMove = { card, from, to };

  return {
    outcome: { kind: "moved", move },
    session: { drag: IDLE.drag, landing: [...session.landing, move] },
  } satisfies KanbanStep;
};

export const stepKanban = (
  session: KanbanSession,
  event: KanbanEvent,
  ids: KanbanColumns<string>,
) => {
  const unchanged: KanbanStep = { outcome: null, session };
  const { drag } = session;

  switch (event.type) {
    case "pick": {
      if (drag.kind !== "idle" || Object.hasOwn(ids, event.card)) {
        return unchanged;
      }

      const column = columnOf(landed(session.landing, ids, itself).board, itself, event.card);

      return (
        column === null
          ? unchanged
          : {
              outcome: { card: event.card, column, kind: "picked" },
              session: { ...session, drag: { card: event.card, kind: "holding", over: column } },
            }
      ) satisfies KanbanStep;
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
      } satisfies KanbanStep;
    }

    case "drop": {
      return drag.kind === "idle" ? unchanged : dropped(session, drag, event.target, ids);
    }

    case "cancel": {
      return (
        drag.kind === "idle"
          ? unchanged
          : {
              outcome: { card: drag.card, kind: "cancelled" },
              session: { ...session, drag: IDLE.drag },
            }
      ) satisfies KanbanStep;
    }

    case "settled": {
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
