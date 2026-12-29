"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { useIsHydrated } from "@base-ui/utils/hydration";
import {
  closestCenter,
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type {
  DragEndEvent,
  DraggableAttributes,
  DraggableSyntheticListeners,
  DropAnimation,
  Modifiers,
} from "@dnd-kit/core";
import {
  restrictToHorizontalAxis,
  restrictToParentElement,
  restrictToVerticalAxis,
} from "@dnd-kit/modifiers";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "cn";
import * as React from "react";
import { createPortal } from "react-dom";

type Orientation = "horizontal" | "vertical";

/** One drag: the item at `from` in the list as it was went to `to`, where another item lay. */
interface SortableMove {
  from: number;
  to: number;
}

const MODIFIERS: Record<Orientation, Modifiers> = {
  horizontal: [restrictToHorizontalAxis, restrictToParentElement],
  vertical: [restrictToVerticalAxis, restrictToParentElement],
};

const STRATEGIES = {
  horizontal: horizontalListSortingStrategy,
  vertical: verticalListSortingStrategy,
} as const;

export const DROP_ANIMATION: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0.4" } } }),
};

interface SortableRootContextValue {
  itemIds: string[];
  orientation: Orientation;
}

const SortableRootContext = React.createContext<SortableRootContextValue | null>(null);

const useSortableRootContext = (consumerName: string) => {
  const context = React.use(SortableRootContext);

  if (!context) {
    throw new Error(`\`${consumerName}\` must be used within \`Sortable\``);
  }

  return context;
};

interface SortableProps<TItem> {
  children: React.ReactNode;
  getItemValue: (item: TItem) => string;
  onValueChange: (value: TItem[], move: SortableMove) => void;
  /** How the items are laid out (and may move): a column by default. */
  orientation?: Orientation;
  value: TItem[];
}

/**
 * A drag-and-drop reorderable list (dnd-kit) with keyboard support, a column unless `orientation`
 * says otherwise. Controlled: `value` is the list, `getItemValue` names each item by a unique,
 * non-empty string, and `onValueChange` receives the reordered list and the move that made it.
 */
const Sortable = <TItem,>({
  children,
  getItemValue,
  onValueChange,
  orientation = "vertical",
  value,
}: SortableProps<TItem>) => {
  const id = React.useId();

  const sensors = useSensors(
    useSensor(MouseSensor),
    useSensor(TouchSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const itemIds = React.useMemo(() => value.map(getItemValue), [value, getItemValue]);

  const onDragEnd = React.useCallback(
    ({ active, over }: DragEndEvent) => {
      if (!over || active.id === over.id) {
        return;
      }

      const from = itemIds.indexOf(String(active.id));
      const to = itemIds.indexOf(String(over.id));

      if (from !== -1 && to !== -1) {
        onValueChange(arrayMove(value, from, to), { from, to });
      }
    },
    [itemIds, onValueChange, value],
  );

  const context = React.useMemo(() => ({ itemIds, orientation }), [itemIds, orientation]);

  return (
    <SortableRootContext value={context}>
      <DndContext
        id={id}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={MODIFIERS[orientation]}
        onDragEnd={onDragEnd}
      >
        {children}
      </DndContext>
    </SortableRootContext>
  );
};

const SortableContent = ({ render, ...props }: useRender.ComponentProps<"div">) => {
  const { itemIds, orientation } = useSortableRootContext("SortableContent");

  const element = useRender({
    defaultTagName: "div",
    props,
    render,
    state: { slot: "sortable-content" },
  });

  return (
    <SortableContext items={itemIds} strategy={STRATEGIES[orientation]}>
      {element}
    </SortableContext>
  );
};

interface SortableItemContextValue {
  attributes: DraggableAttributes;
  isDragging: boolean;
  listeners: DraggableSyntheticListeners;
  setActivatorNodeRef: (node: HTMLElement | null) => void;
}

const SortableItemContext = React.createContext<SortableItemContextValue | null>(null);

type SortableItemProps = useRender.ComponentProps<"div"> & {
  /** The item's id, as returned by `getItemValue`. */
  value: string;
};

const SortableItem = ({ value, render, ...props }: SortableItemProps) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: value });

  const itemContext = React.useMemo(
    () => ({ attributes, isDragging, listeners, setActivatorNodeRef }),
    [attributes, isDragging, listeners, setActivatorNodeRef],
  );

  const element = useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(isDragging && "opacity-50"),
        style: { transform: CSS.Translate.toString(transform), transition },
      },
      props,
    ),
    ref: setNodeRef,
    render,
    state: { dragging: isDragging, slot: "sortable-item" },
  });

  return <SortableItemContext value={itemContext}>{element}</SortableItemContext>;
};

const HANDLE_VARIANTS = {
  default: "",
  grip: "rounded p-0.5 text-muted-foreground hover:bg-accent",
  tab: "absolute inset-y-0 -left-1 z-1 flex w-3 items-center justify-center rounded-sm opacity-0 outline-none group-hover/tab:opacity-60 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50",
} as const;

const SortableItemHandle = ({
  className,
  render,
  variant = "default",
  ...props
}: useRender.ComponentProps<"button"> & { variant?: keyof typeof HANDLE_VARIANTS }) => {
  const itemContext = React.use(SortableItemContext);

  if (!itemContext) {
    throw new Error("`SortableItemHandle` must be used within `SortableItem`");
  }

  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(
          "cursor-grab touch-none select-none data-dragging:cursor-grabbing",
          HANDLE_VARIANTS[variant],
          className,
        ),
        type: "button",
      },
      itemContext.attributes,
      itemContext.listeners,
      props,
    ),
    ref: itemContext.setActivatorNodeRef,
    render,
    state: { dragging: itemContext.isDragging, slot: "sortable-item-handle" },
  });
};

/** What follows the pointer while dragging; rendered in a portal on `document.body`. */
const SortableOverlay = ({ children }: { children: React.ReactNode }) => {
  const { orientation } = useSortableRootContext("SortableOverlay");
  const isHydrated = useIsHydrated();

  if (!isHydrated) {
    return null;
  }

  return createPortal(
    <DragOverlay
      dropAnimation={DROP_ANIMATION}
      modifiers={MODIFIERS[orientation]}
      className="cursor-grabbing"
    >
      {children}
    </DragOverlay>,
    document.body,
  );
};

export { arrayMove } from "@dnd-kit/sortable";

export { Sortable, SortableContent, SortableItem, SortableItemHandle, SortableOverlay };

export type { SortableMove };
