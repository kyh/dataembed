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
  DndContextProps,
  DragCancelEvent,
  DragEndEvent,
  DraggableAttributes,
  DraggableSyntheticListeners,
  DragOverEvent,
  DragStartEvent,
  DropAnimation,
  KeyboardCoordinateGetter,
  MeasuringConfiguration,
  UniqueIdentifier,
} from "@dnd-kit/core";
import {
  arrayMove,
  defaultAnimateLayoutChanges,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import type { AnimateLayoutChanges, SortableContextProps } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "cn";
import * as React from "react";
import { createPortal } from "react-dom";

/**
 * A board of columns of cards that drag between and within columns (Dice UI's kanban on dnd-kit,
 * adapted to Base UI). Controlled: `value` maps each column's id to its items, in column order,
 * and `getItemValue` names each item by an id unique across the board. While a card is dragged
 * over another column, `onValueChange` receives the board with the card moved there; a drop that
 * reorders a column's cards, or the columns, goes to `onMove` when given, else `onValueChange`.
 * With the keyboard, Space or Enter picks a card up, the arrows move it to the nearest column or
 * card that way, and Space or Enter drops it (Escape cancels).
 */

type Orientation = "horizontal" | "vertical";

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
    "To pick up a card or column, press Space or Enter. While dragging, use the arrow keys to move it. Press Space or Enter again to drop it in its new place, or Escape to cancel.",
};

const DROP_ANIMATION: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0.4" } } }),
};

const sortingStrategyOf = (orientation: Orientation) =>
  orientation === "horizontal" ? horizontalListSortingStrategy : verticalListSortingStrategy;

interface KanbanContextValue {
  activeId: UniqueIdentifier | null;
  /** Each column's item ids, in order. */
  itemIds: Readonly<Record<UniqueIdentifier, UniqueIdentifier[]>>;
  modifiers: DndContextProps["modifiers"];
  orientation: Orientation;
  strategy: SortableContextProps["strategy"];
}

const KanbanContext = React.createContext<KanbanContextValue | null>(null);

const useKanbanContext = (consumerName: string): KanbanContextValue => {
  const context = React.use(KanbanContext);
  if (!context) {
    throw new Error(`\`${consumerName}\` must be used within \`Kanban\``);
  }
  return context;
};

type KanbanProps<T> = Omit<DndContextProps, "collisionDetection"> & {
  /** An item's id, unique across the board and never empty. */
  getItemValue: (item: T) => UniqueIdentifier;
  /** A drop that reorders a column's cards or the columns; without it, `onValueChange` gets it. */
  onMove?: (event: DragEndEvent & { activeIndex: number; overIndex: number }) => void;
  onValueChange?: (columns: Record<UniqueIdentifier, T[]>) => void;
  /** How the columns are laid out. */
  orientation?: Orientation;
  /** How cards sort within a column. */
  strategy?: SortableContextProps["strategy"];
  value: Record<UniqueIdentifier, T[]>;
};

const Kanban = <T,>({
  accessibility,
  getItemValue,
  modifiers,
  onDragCancel: onDragCancelProp,
  onDragEnd: onDragEndProp,
  onDragOver: onDragOverProp,
  onDragStart: onDragStartProp,
  onMove,
  onValueChange,
  orientation = "horizontal",
  strategy = verticalListSortingStrategy,
  value,
  ...props
}: KanbanProps<T>) => {
  const id = React.useId();
  const [activeId, setActiveId] = React.useState<UniqueIdentifier | null>(null);
  const lastOverIdRef = React.useRef<UniqueIdentifier | null>(null);
  const hasMovedRef = React.useRef(false);
  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_SENSOR),
    useSensor(TouchSensor, TOUCH_SENSOR),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR),
  );

  const columnIds = React.useMemo(() => Object.keys(value), [value]);
  const itemIds = React.useMemo(
    () =>
      Object.fromEntries(
        Object.entries(value).map(([column, items]) => [column, items.map(getItemValue)]),
      ),
    [value, getItemValue],
  );

  /** The column `targetId` names, or the one holding the item it names. */
  const columnOf = React.useCallback(
    (targetId: UniqueIdentifier): string | null => {
      if (targetId in itemIds) {
        return String(targetId);
      }
      return columnIds.find((column) => itemIds[column]?.includes(targetId)) ?? null;
    },
    [columnIds, itemIds],
  );

  /** Where `targetId` sits: a column among the columns, or a card within its column. */
  const placeOf = React.useCallback(
    (targetId: UniqueIdentifier) => {
      if (targetId in itemIds) {
        return {
          column: null,
          position: columnIds.indexOf(String(targetId)) + 1,
          total: columnIds.length,
        };
      }
      const column = columnOf(targetId);
      const ids = column === null ? [] : (itemIds[column] ?? []);
      return { column, position: ids.indexOf(targetId) + 1, total: ids.length };
    },
    [columnIds, columnOf, itemIds],
  );

  const collisionDetection: CollisionDetection = React.useCallback(
    (args) => {
      if (activeId !== null && activeId in itemIds) {
        return closestCenter({
          ...args,
          droppableContainers: args.droppableContainers.filter(
            (container) => container.id in itemIds,
          ),
        });
      }
      const pointerIntersections = pointerWithin(args);
      const intersections =
        pointerIntersections.length > 0 ? pointerIntersections : rectIntersection(args);
      let overId = getFirstCollision(intersections, "id");
      if (overId === null) {
        if (hasMovedRef.current) {
          lastOverIdRef.current = activeId;
        }
        return lastOverIdRef.current === null ? [] : [{ id: lastOverIdRef.current }];
      }
      const columnItems = itemIds[overId];
      if (columnItems && columnItems.length > 0) {
        const [closestItem] = closestCenter({
          ...args,
          droppableContainers: args.droppableContainers.filter(
            (container) => container.id !== overId && columnItems.includes(container.id),
          ),
        });
        overId = closestItem?.id ?? overId;
      }
      lastOverIdRef.current = overId;
      return [{ id: overId }];
    },
    [activeId, itemIds],
  );

  const onDragStart = React.useCallback(
    (event: DragStartEvent) => {
      onDragStartProp?.(event);
      if (!event.activatorEvent.defaultPrevented) {
        setActiveId(event.active.id);
      }
    },
    [onDragStartProp],
  );

  const onDragOver = React.useCallback(
    (event: DragOverEvent) => {
      onDragOverProp?.(event);
      const { active, over } = event;
      if (event.activatorEvent.defaultPrevented || !over) {
        return;
      }
      const activeColumn = columnOf(active.id);
      const overColumn = columnOf(over.id);
      const activeItems = activeColumn === null ? undefined : value[activeColumn];
      const overItems = overColumn === null ? undefined : value[overColumn];
      if (activeColumn === null || overColumn === null || !activeItems || !overItems) {
        return;
      }
      const activeIndex = activeItems.findIndex((item) => getItemValue(item) === active.id);
      if (activeColumn === overColumn) {
        const overIndex = activeItems.findIndex((item) => getItemValue(item) === over.id);
        if (activeIndex !== overIndex) {
          onValueChange?.({
            ...value,
            [activeColumn]: arrayMove(activeItems, activeIndex, overIndex),
          });
        }
        return;
      }
      const activeItem = activeItems[activeIndex];
      if (activeItem === undefined) {
        return;
      }
      onValueChange?.({
        ...value,
        [activeColumn]: activeItems.filter((item) => getItemValue(item) !== active.id),
        [overColumn]: [...overItems, activeItem],
      });
      hasMovedRef.current = true;
    },
    [columnOf, getItemValue, onDragOverProp, onValueChange, value],
  );

  /** A drop on another place among the columns, or within a column. */
  const reorderOnDrop = React.useCallback(
    (event: DragEndEvent, over: NonNullable<DragEndEvent["over"]>) => {
      const { active } = event;
      if (active.id in itemIds && over.id in itemIds) {
        const activeIndex = columnIds.indexOf(String(active.id));
        const overIndex = columnIds.indexOf(String(over.id));
        if (activeIndex === overIndex) {
          return;
        }
        if (onMove) {
          onMove({ ...event, activeIndex, overIndex });
          return;
        }
        const reordered: Record<UniqueIdentifier, T[]> = {};
        for (const column of arrayMove(columnIds, activeIndex, overIndex)) {
          reordered[column] = value[column] ?? [];
        }
        onValueChange?.(reordered);
        return;
      }
      const activeColumn = columnOf(active.id);
      const items = activeColumn === null ? undefined : value[activeColumn];
      if (activeColumn === null || activeColumn !== columnOf(over.id) || !items) {
        return;
      }
      const activeIndex = items.findIndex((item) => getItemValue(item) === active.id);
      const overIndex = items.findIndex((item) => getItemValue(item) === over.id);
      if (activeIndex === overIndex) {
        return;
      }
      if (onMove) {
        onMove({ ...event, activeIndex, overIndex });
        return;
      }
      onValueChange?.({ ...value, [activeColumn]: arrayMove(items, activeIndex, overIndex) });
    },
    [columnIds, columnOf, getItemValue, itemIds, onMove, onValueChange, value],
  );

  const onDragEnd = React.useCallback(
    (event: DragEndEvent) => {
      onDragEndProp?.(event);
      if (event.activatorEvent.defaultPrevented) {
        return;
      }
      if (event.over) {
        reorderOnDrop(event, event.over);
      }
      setActiveId(null);
      hasMovedRef.current = false;
    },
    [onDragEndProp, reorderOnDrop],
  );

  const onDragCancel = React.useCallback(
    (event: DragCancelEvent) => {
      onDragCancelProp?.(event);
      if (!event.activatorEvent.defaultPrevented) {
        setActiveId(null);
        hasMovedRef.current = false;
      }
    },
    [onDragCancelProp],
  );

  const announcements = React.useMemo((): Announcements => {
    const kindOf = (targetId: UniqueIdentifier) => (targetId in itemIds ? "Column" : "Card");
    /** "position 2 of 3", plus "in <column>" when the card left its column. */
    const placeText = (activeKey: UniqueIdentifier, overKey: UniqueIdentifier) => {
      const place = placeOf(overKey);
      const moved = place.column !== null && place.column !== columnOf(activeKey);
      return `position ${place.position} of ${place.total}${moved ? ` in ${place.column}` : ""}`;
    };
    return {
      onDragCancel: ({ active }) => `Dragging was cancelled. ${kindOf(active.id)} was dropped.`,
      onDragEnd: ({ active, over }) =>
        over ? `${kindOf(active.id)} was dropped at ${placeText(active.id, over.id)}` : undefined,
      onDragOver: ({ active, over }) =>
        over ? `${kindOf(active.id)} is now at ${placeText(active.id, over.id)}` : undefined,
      onDragStart: ({ active }) => {
        const place = placeOf(active.id);
        return `Picked up ${kindOf(active.id).toLowerCase()} at position ${place.position} of ${place.total}`;
      },
    };
  }, [columnOf, itemIds, placeOf]);

  const contextValue = React.useMemo(
    () => ({ activeId, itemIds, modifiers, orientation, strategy }),
    [activeId, itemIds, modifiers, orientation, strategy],
  );

  return (
    <KanbanContext value={contextValue}>
      <DndContext
        collisionDetection={collisionDetection}
        modifiers={modifiers}
        sensors={sensors}
        {...props}
        id={id}
        measuring={MEASURING}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
        accessibility={{
          announcements,
          screenReaderInstructions: SCREEN_READER_INSTRUCTIONS,
          ...accessibility,
        }}
      />
    </KanbanContext>
  );
};

/** The columns, laid out by the board's orientation; they sort among themselves. */
const KanbanBoard = ({ className, render, ...props }: useRender.ComponentProps<"div">) => {
  const { itemIds, orientation } = useKanbanContext("KanbanBoard");
  const columnIds = React.useMemo(() => Object.keys(itemIds), [itemIds]);
  const element = useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(
          "flex size-full gap-4",
          orientation === "horizontal" ? "flex-row" : "flex-col",
          className,
        ),
      },
      props,
    ),
    render,
    state: { orientation, slot: "kanban-board" },
  });
  return (
    <SortableContext items={columnIds} strategy={sortingStrategyOf(orientation)}>
      {element}
    </SortableContext>
  );
};

/** What a column's or card's handle binds to. */
interface DragHandleContextValue {
  attributes: DraggableAttributes;
  disabled: boolean;
  /** The column's or card's element id, which its handle controls. */
  id: string;
  isDragging: boolean;
  listeners: DraggableSyntheticListeners;
  setActivatorNodeRef: (node: HTMLElement | null) => void;
}

const KanbanColumnContext = React.createContext<DragHandleContextValue | null>(null);
const KanbanItemContext = React.createContext<DragHandleContextValue | null>(null);

/** A column animates into place even after a drop, so the others never jump. */
const animateLayoutChanges: AnimateLayoutChanges = (args) =>
  defaultAnimateLayoutChanges({ ...args, wasDragging: true });

type DraggableProps = useRender.ComponentProps<"div"> & {
  /** The whole column or card is the drag handle (else a `…Handle` inside it is). */
  asHandle?: boolean;
  disabled?: boolean;
  /** Its id in the board's `value`: a column's key, or a card's `getItemValue`. */
  value: UniqueIdentifier;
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
  sortable?: { animateLayoutChanges: AnimateLayoutChanges },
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
  } = useSortable({ ...sortable, disabled, id: value });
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

type KanbanColumnProps = DraggableProps;

/** One column: its cards sort within it, and cards from other columns drop into it. */
const KanbanColumn = (props: KanbanColumnProps) => {
  const { itemIds, strategy } = useKanbanContext("KanbanColumn");
  const { element, handle } = useDraggableElement(
    props,
    {
      baseClassName:
        "flex size-full flex-col gap-1.5 rounded-lg border bg-muted p-2.5 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:bg-card",
      slot: "kanban-column",
    },
    { animateLayoutChanges },
  );
  return (
    <KanbanColumnContext value={handle}>
      <SortableContext items={itemIds[props.value] ?? []} strategy={strategy}>
        {element}
      </SortableContext>
    </KanbanColumnContext>
  );
};

type KanbanItemProps = DraggableProps;

/** One card. */
const KanbanItem = (props: KanbanItemProps) => {
  const { element, handle } = useDraggableElement(props, {
    baseClassName:
      "focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:outline-hidden",
    slot: "kanban-item",
  });
  return <KanbanItemContext value={handle}>{element}</KanbanItemContext>;
};

/** The button a column or card is dragged by. */
const useHandleElement = (
  context: DragHandleContextValue,
  { className, disabled, ref, render, ...props }: useRender.ComponentProps<"button">,
  slot: string,
) => {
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
    state: { disabled: isDisabled, dragging: context.isDragging, slot },
  });
};

const KanbanColumnHandle = (props: useRender.ComponentProps<"button">) => {
  const context = React.use(KanbanColumnContext);
  if (!context) {
    throw new Error("`KanbanColumnHandle` must be used within `KanbanColumn`");
  }
  return useHandleElement(context, props, "kanban-column-handle");
};

const KanbanItemHandle = (props: useRender.ComponentProps<"button">) => {
  const context = React.use(KanbanItemContext);
  if (!context) {
    throw new Error("`KanbanItemHandle` must be used within `KanbanItem`");
  }
  return useHandleElement(context, props, "kanban-item-handle");
};

type KanbanOverlayProps = Omit<React.ComponentProps<typeof DragOverlay>, "children"> & {
  /**
   * What follows the pointer, for the dragged column or card: a plain copy of it, never a
   * `KanbanColumn` or `KanbanItem` (dnd-kit would then see the dragged id twice).
   */
  children: (active: { value: UniqueIdentifier; variant: "column" | "item" }) => React.ReactNode;
  /** Where the overlay is portaled; `document.body` by default. */
  container?: Element | DocumentFragment | null;
};

/** What follows the pointer while dragging; rendered in a portal once hydrated. */
const KanbanOverlay = ({ children, container, ...props }: KanbanOverlayProps) => {
  const { activeId, itemIds, modifiers } = useKanbanContext("KanbanOverlay");
  const isHydrated = useIsHydrated();
  if (!isHydrated) {
    return null;
  }
  return createPortal(
    <DragOverlay
      dropAnimation={DROP_ANIMATION}
      modifiers={modifiers}
      className="cursor-grabbing"
      {...props}
    >
      {activeId === null
        ? null
        : children({ value: activeId, variant: activeId in itemIds ? "column" : "item" })}
    </DragOverlay>,
    container ?? document.body,
  );
};

export {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanColumnHandle,
  KanbanItem,
  KanbanItemHandle,
  KanbanOverlay,
};
export type { KanbanProps };
