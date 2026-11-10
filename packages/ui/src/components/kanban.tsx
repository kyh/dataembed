"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { useIsHydrated } from "@base-ui/utils/hydration";
import {
  closestCenter,
  closestCorners,
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  getFirstCollision,
  KeyboardCode,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type {
  Announcements,
  ClientRect,
  CollisionDetection,
  DragEndEvent,
  DraggableAttributes,
  DraggableSyntheticListeners,
  DragOverEvent,
  DragStartEvent,
  DropAnimation,
  KeyboardCoordinateGetter,
  MeasuringConfiguration,
} from "@dnd-kit/core";
import {
  defaultAnimateLayoutChanges,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import type { AnimateLayoutChanges, UseSortableArguments } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "cn";
import * as React from "react";
import { createPortal } from "react-dom";

import { IDLE, showKanban, stepKanban } from "./kanban-drag";
import type {
  KanbanCardMove,
  KanbanColumns,
  KanbanDrag,
  KanbanEvent,
  KanbanOutcome,
  KanbanSession,
} from "./kanban-drag";

/**
 * A board of columns of cards that drag between columns (Dice UI's kanban on dnd-kit, adapted to
 * Base UI). Controlled: `value` maps each column's id to its cards, in column order, and
 * `getItemValue` names each card by an id unique across the board, column ids included. One drag
 * session lives here (its rules in kanban-drag.ts): `children` gets the board as it shows, and a
 * drop on another column is reported once, to `onCardMove`. Cards keep `value`'s order, so a drop
 * within a column reports nothing. With the keyboard, Space or Enter picks a card up, the arrows
 * move it to the nearest column or card that way, and Space or Enter drops it (Escape cancels).
 */

const DIRECTIONS = new Set<string>([
  KeyboardCode.Down,
  KeyboardCode.Left,
  KeyboardCode.Right,
  KeyboardCode.Up,
]);

/** Whether `rect` lies past `from` in the direction of the arrow key `code`. */
const liesToward = (code: string, from: ClientRect, rect: ClientRect): boolean => {
  switch (code) {
    case KeyboardCode.Down: {
      return from.top < rect.top;
    }
    case KeyboardCode.Up: {
      return from.top > rect.top;
    }
    case KeyboardCode.Left: {
      return from.left >= rect.left + rect.width;
    }
    case KeyboardCode.Right: {
      return from.left + from.width <= rect.left;
    }
    default: {
      return false;
    }
  }
};

/** An arrow key moves the dragged card onto the closest column or card in that direction. */
const coordinateGetter: KeyboardCoordinateGetter = (event, { context }) => {
  if (!DIRECTIONS.has(event.code)) {
    return;
  }
  event.preventDefault();
  const { active, collisionRect, droppableContainers, droppableRects } = context;
  if (!active || !collisionRect) {
    return;
  }
  const candidates = droppableContainers.getEnabled().filter((container) => {
    const rect = droppableRects.get(container.id);
    return rect !== undefined && liesToward(event.code, collisionRect, rect);
  });
  const closestId = getFirstCollision(
    closestCorners({
      active,
      collisionRect,
      droppableContainers: candidates,
      droppableRects,
      pointerCoordinates: null,
    }),
    "id",
  );
  const rect = closestId === null ? null : droppableContainers.get(closestId)?.rect.current;
  return rect ? { x: rect.left, y: rect.top } : undefined;
};

/** A press on a card's link or menu stays a click; a touch drag starts on a long press. */
const MOUSE_SENSOR = { activationConstraint: { distance: 4 } };
const TOUCH_SENSOR = { activationConstraint: { delay: 250, tolerance: 5 } };
const KEYBOARD_SENSOR = { coordinateGetter };

const MEASURING: MeasuringConfiguration = {
  droppable: { strategy: MeasuringStrategy.Always },
};

const SCREEN_READER_INSTRUCTIONS = {
  draggable:
    "To pick up a card, press Space or Enter. While dragging, use the arrow keys to move it. Press Space or Enter again to drop it in its new place, or Escape to cancel.",
};

const DROP_ANIMATION: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0.4" } } }),
};

const itself = (id: string) => id;

interface Labels {
  cardLabel: (card: string) => string;
  columnLabel: (column: string) => string;
}

const wordsFor = (
  outcome: KanbanOutcome | null,
  { cardLabel, columnLabel }: Labels,
): string | undefined => {
  if (outcome === null) {
    return undefined;
  }
  switch (outcome.kind) {
    case "picked": {
      return `Picked up ${cardLabel(outcome.card)} in ${columnLabel(outcome.column)}`;
    }
    case "over": {
      return `${cardLabel(outcome.card)} is over ${columnLabel(outcome.column)}`;
    }
    case "moved": {
      return `Moved ${cardLabel(outcome.move.card)} to ${columnLabel(outcome.move.to)}`;
    }
    case "stayed": {
      return `${cardLabel(outcome.card)} stayed in ${columnLabel(outcome.column)}`;
    }
    case "gone": {
      return `${cardLabel(outcome.card)} is no longer on the board`;
    }
    case "cancelled": {
      return `Moving ${cardLabel(outcome.card)} was cancelled.`;
    }
    default: {
      return outcome satisfies never;
    }
  }
};

/**
 * The board's drag session, outside React. dnd-kit announces synchronously right after each
 * handler, before a render, so the words come from `said`, never from rendered state. `said` is
 * the last pick, over, drop or cancel: a settle can run inside the drop's handler (an `onCardMove`
 * that throws at once) and must not take its words.
 */
const createDragStore = () => {
  let session: KanbanSession = IDLE;
  let said: KanbanOutcome | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => session,
    said: () => said,
    step: (event: KanbanEvent, ids: KanbanColumns<string>) => {
      const next = stepKanban(session, event, ids);
      if (event.type !== "settled" && event.type !== "synced") {
        said = next.outcome;
      }
      if (next.session !== session) {
        ({ session } = next);
        for (const listener of listeners) {
          listener();
        }
      }
      return next.outcome;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

interface KanbanContextValue {
  drag: KanbanDrag;
  /** Each column's card ids as they show, in order. */
  itemIds: KanbanColumns<string>;
}

const KanbanContext = React.createContext<KanbanContextValue | null>(null);

const useKanbanContext = (consumerName: string): KanbanContextValue => {
  const context = React.use(KanbanContext);
  if (!context) {
    throw new Error(`\`${consumerName}\` must be used within \`Kanban\``);
  }
  return context;
};

type KanbanProps<T> = Labels & {
  children: (shown: KanbanColumns<T>) => React.ReactNode;
  /** A card's id, unique across the board, column ids included. */
  getItemValue: (item: T) => string;
  /**
   * A drop on another column. The card shows there until `value` no longer holds it where it was,
   * or the returned promise settles; at once if nothing is returned. A rejection only ends the
   * preview.
   */
  onCardMove: (move: KanbanCardMove) => void | Promise<void>;
  value: KanbanColumns<T>;
};

const Kanban = <T,>({
  cardLabel,
  children,
  columnLabel,
  getItemValue,
  onCardMove,
  value,
}: KanbanProps<T>) => {
  const id = React.useId();
  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_SENSOR),
    useSensor(TouchSensor, TOUCH_SENSOR),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR),
  );
  // oxlint-disable-next-line react/hook-use-state -- made once for the board's life: nothing sets it
  const [store] = React.useState(createDragStore);
  const session = React.useSyncExternalStore(store.subscribe, store.read, store.read);

  const ids = React.useMemo(
    () =>
      Object.fromEntries(
        Object.entries(value).map(([column, items]) => [column, items.map(getItemValue)]),
      ),
    [value, getItemValue],
  );
  // Every committed change of `value`, so a landing ends once its card left where it was.
  React.useEffect(() => {
    store.step({ type: "synced" }, ids);
  }, [store, ids]);
  const shown = React.useMemo(
    () => showKanban(session, value, getItemValue),
    [session, value, getItemValue],
  );
  const itemIds = React.useMemo(() => showKanban(session, ids, itself), [session, ids]);
  // Collision detection runs on every pointer move: a card's column is one lookup.
  const columnByItemId = React.useMemo(
    () =>
      new Map(
        Object.entries(itemIds).flatMap(([column, items]) =>
          items.map((item): [string, string] => [item, column]),
        ),
      ),
    [itemIds],
  );

  const collisionDetection: CollisionDetection = React.useCallback(
    (args) => {
      const pointerIntersections = pointerWithin(args);
      const intersections =
        pointerIntersections.length > 0 ? pointerIntersections : rectIntersection(args);
      const overId = getFirstCollision(intersections, "id");
      // Off every target the card is over itself: its own place, so a drop goes by the hover.
      if (overId === null) {
        return [{ id: args.active.id }];
      }
      if (columnByItemId.has(String(overId))) {
        return [{ id: overId }];
      }
      const [closestItem] = closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter(
          (container) => columnByItemId.get(String(container.id)) === overId,
        ),
      });
      return [{ id: closestItem?.id ?? overId }];
    },
    [columnByItemId],
  );

  const land = async (move: KanbanCardMove) => {
    try {
      await onCardMove(move);
    } catch {
      // The caller answers its own failure (its toast and undo): a rejection only ends the preview.
    }
    store.step({ move, type: "settled" }, ids);
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    store.step({ card: String(active.id), type: "pick" }, ids);
  };
  const onDragOver = ({ over }: DragOverEvent) => {
    if (over) {
      store.step({ target: String(over.id), type: "over" }, ids);
    }
  };
  const onDragEnd = ({ over }: DragEndEvent) => {
    const outcome = store.step({ target: over ? String(over.id) : null, type: "drop" }, ids);
    if (outcome?.kind === "moved") {
      void land(outcome.move);
    }
  };
  const onDragCancel = () => {
    store.step({ type: "cancel" }, ids);
  };

  const accessibility = React.useMemo(() => {
    const words = () => wordsFor(store.said(), { cardLabel, columnLabel });
    const announcements: Announcements = {
      onDragCancel: words,
      onDragEnd: words,
      onDragOver: ({ over }) => (over ? words() : undefined),
      onDragStart: words,
    };
    return { announcements, screenReaderInstructions: SCREEN_READER_INSTRUCTIONS };
  }, [store, cardLabel, columnLabel]);

  const contextValue = React.useMemo(() => ({ drag: session.drag, itemIds }), [session, itemIds]);

  return (
    <KanbanContext value={contextValue}>
      <DndContext
        id={id}
        accessibility={accessibility}
        collisionDetection={collisionDetection}
        measuring={MEASURING}
        onDragCancel={onDragCancel}
        onDragEnd={onDragEnd}
        onDragOver={onDragOver}
        onDragStart={onDragStart}
        sensors={sensors}
      >
        {children(shown)}
      </DndContext>
    </KanbanContext>
  );
};

/** The columns, side by side; they slide into place when one hides or appears. */
const KanbanBoard = ({ className, render, ...props }: useRender.ComponentProps<"div">) => {
  const { itemIds } = useKanbanContext("KanbanBoard");
  const columnIds = React.useMemo(() => Object.keys(itemIds), [itemIds]);
  const element = useRender({
    defaultTagName: "div",
    props: mergeProps<"div">({ className: cn("flex size-full flex-row gap-4", className) }, props),
    render,
    state: { slot: "kanban-board" },
  });
  return (
    <SortableContext items={columnIds} strategy={horizontalListSortingStrategy}>
      {element}
    </SortableContext>
  );
};

/** What a card's handle binds to. */
interface DragHandleContextValue {
  attributes: DraggableAttributes;
  disabled: boolean;
  /** The card's element id, which its handle controls. */
  id: string;
  isDragging: boolean;
  listeners: DraggableSyntheticListeners;
  setActivatorNodeRef: (node: HTMLElement | null) => void;
}

const KanbanItemContext = React.createContext<DragHandleContextValue | null>(null);

/** A column animates into place even after a drop, so the others never jump. */
const animateLayoutChanges: AnimateLayoutChanges = (args) =>
  defaultAnimateLayoutChanges({ ...args, wasDragging: true });

/** A column takes drops and slides with its neighbours, but never drags itself. */
const COLUMN_SORTABLE: Pick<UseSortableArguments, "animateLayoutChanges" | "disabled"> = {
  animateLayoutChanges,
  disabled: { draggable: true, droppable: false },
};

type DraggableProps = useRender.ComponentProps<"div"> & {
  /** The whole card is the drag handle (else a `KanbanItemHandle` inside it is). */
  asHandle?: boolean;
  disabled?: boolean;
  /** Its id in the board's `value`: a column's key, or a card's `getItemValue`. */
  value: string;
};

/** dnd-kit's sortable bindings for a column or card, and the element they render on. */
const useDraggableElement = (
  {
    asHandle,
    className,
    disabled = false,
    id: idProp,
    ref,
    render,
    style,
    value,
    ...props
  }: DraggableProps,
  { baseClassName, slot }: { baseClassName: string; slot: string },
  sortable?: Pick<UseSortableArguments, "animateLayoutChanges" | "disabled">,
) => {
  const instanceId = React.useId();
  const id = idProp ?? instanceId;
  const {
    attributes,
    isDragging,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ disabled, ...sortable, id: value });
  const handle = React.useMemo(
    () => ({ attributes, disabled, id, isDragging, listeners, setActivatorNodeRef }),
    [attributes, disabled, id, isDragging, listeners, setActivatorNodeRef],
  );
  const element = useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(
          baseClassName,
          asHandle && "touch-none select-none",
          asHandle && !isDragging && "cursor-grab",
          isDragging && "cursor-grabbing opacity-50",
          disabled && "pointer-events-none opacity-50",
          className,
        ),
        id,
        style: { transform: CSS.Translate.toString(transform), transition, ...style },
      },
      asHandle && !disabled ? { ...attributes, ...listeners } : undefined,
      props,
    ),
    ref: [ref ?? null, setNodeRef],
    render,
    state: { disabled, dragging: isDragging, slot },
  });
  return { element, handle };
};

type KanbanColumnProps = Omit<DraggableProps, "asHandle" | "disabled">;

const NO_ITEMS: readonly string[] = [];

/** One column: cards from other columns drop into it, and its own sort within it. */
const KanbanColumn = (props: KanbanColumnProps) => {
  const { itemIds } = useKanbanContext("KanbanColumn");
  const { element } = useDraggableElement(
    props,
    {
      baseClassName:
        "flex size-full flex-col gap-1.5 rounded-lg border bg-muted p-2.5 dark:bg-card",
      slot: "kanban-column",
    },
    COLUMN_SORTABLE,
  );
  const shown = itemIds[props.value] ?? NO_ITEMS;
  // SortableContext takes a mutable array; it copies what it reads.
  const items = React.useMemo(() => [...shown], [shown]);
  return (
    <SortableContext items={items} strategy={verticalListSortingStrategy}>
      {element}
    </SortableContext>
  );
};

type KanbanItemProps = DraggableProps;

const KanbanItem = (props: KanbanItemProps) => {
  const { element, handle } = useDraggableElement(props, {
    baseClassName:
      "focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:outline-hidden",
    slot: "kanban-item",
  });
  return <KanbanItemContext value={handle}>{element}</KanbanItemContext>;
};

/** The button a card is dragged by. */
const KanbanItemHandle = ({
  className,
  disabled,
  ref,
  render,
  ...props
}: useRender.ComponentProps<"button">) => {
  const context = React.use(KanbanItemContext);
  if (!context) {
    throw new Error("`KanbanItemHandle` must be used within `KanbanItem`");
  }
  const isDisabled = disabled ?? context.disabled;
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        "aria-controls": context.id,
        className: cn(
          "cursor-grab select-none disabled:pointer-events-none disabled:opacity-50 data-dragging:cursor-grabbing",
          className,
        ),
        disabled: isDisabled,
        type: "button",
      },
      isDisabled ? undefined : { ...context.attributes, ...context.listeners },
      props,
    ),
    ref: [ref ?? null, context.setActivatorNodeRef],
    render,
    state: { disabled: isDisabled, dragging: context.isDragging, slot: "kanban-item-handle" },
  });
};

type KanbanOverlayProps = Omit<React.ComponentProps<typeof DragOverlay>, "children"> & {
  /**
   * What follows the pointer for the dragged card: a plain copy of it, never a `KanbanItem`
   * (dnd-kit would then see the dragged id twice).
   */
  children: (card: string) => React.ReactNode;
  /** Where the overlay is portaled; `document.body` by default. */
  container?: Element | DocumentFragment | null;
};

/** What follows the pointer while dragging; rendered in a portal once hydrated. */
const KanbanOverlay = ({ children, container, ...props }: KanbanOverlayProps) => {
  const { drag } = useKanbanContext("KanbanOverlay");
  const isHydrated = useIsHydrated();
  if (!isHydrated) {
    return null;
  }
  return createPortal(
    <DragOverlay dropAnimation={DROP_ANIMATION} className="cursor-grabbing" {...props}>
      {drag.kind === "holding" ? children(drag.card) : null}
    </DragOverlay>,
    container ?? document.body,
  );
};

export { Kanban, KanbanBoard, KanbanColumn, KanbanItem, KanbanItemHandle, KanbanOverlay };
export type { KanbanProps };
