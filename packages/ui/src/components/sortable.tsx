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
  DraggableAttributes,
  DraggableSyntheticListeners,
  DragEndEvent,
  DragStartEvent,
  DropAnimation,
  Modifiers,
  UniqueIdentifier,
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
import type { SortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as React from "react";
import { createPortal } from "react-dom";

import { cn } from "cn";

/**
 * A drag-and-drop reorderable list (dnd-kit) with keyboard support. Controlled: `value` is the
 * list, `getItemValue` names each item by a unique, non-empty string, and `onValueChange`
 * receives the reordered list.
 */
type SortableOrientation = "horizontal" | "vertical";

const ORIENTATION_CONFIG: Record<
  SortableOrientation,
  { modifiers: Modifiers; strategy: SortingStrategy }
> = {
  horizontal: {
    modifiers: [restrictToHorizontalAxis, restrictToParentElement],
    strategy: horizontalListSortingStrategy,
  },
  vertical: {
    modifiers: [restrictToVerticalAxis, restrictToParentElement],
    strategy: verticalListSortingStrategy,
  },
};

const DROP_ANIMATION: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0.4" } } }),
};

interface SortableRootContextValue {
  activeId: UniqueIdentifier | null;
  itemIds: string[];
  orientation: SortableOrientation;
}

const SortableRootContext = React.createContext<SortableRootContextValue | null>(null);

const useSortableRootContext = (consumerName: string): SortableRootContextValue => {
  const context = React.use(SortableRootContext);
  if (!context) {
    throw new Error(`\`${consumerName}\` must be used within \`Sortable\``);
  }
  return context;
};

interface SortableProps<TItem> {
  children: React.ReactNode;
  getItemValue: (item: TItem) => string;
  onValueChange: (value: TItem[]) => void;
  orientation?: SortableOrientation;
  value: TItem[];
}

const Sortable = <TItem,>({
  children,
  getItemValue,
  onValueChange,
  orientation = "vertical",
  value,
}: SortableProps<TItem>) => {
  const id = React.useId();
  const [activeId, setActiveId] = React.useState<UniqueIdentifier | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor),
    useSensor(TouchSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const itemIds = React.useMemo(() => value.map(getItemValue), [value, getItemValue]);

  const onDragStart = React.useCallback((event: DragStartEvent) => {
    setActiveId(event.active.id);
  }, []);

  const onDragEnd = React.useCallback(
    ({ active, over }: DragEndEvent) => {
      setActiveId(null);
      if (!over || active.id === over.id) {
        return;
      }
      const from = itemIds.indexOf(String(active.id));
      const to = itemIds.indexOf(String(over.id));
      if (from !== -1 && to !== -1) {
        onValueChange(arrayMove(value, from, to));
      }
    },
    [itemIds, onValueChange, value],
  );

  const onDragCancel = React.useCallback(() => {
    setActiveId(null);
  }, []);

  const context = React.useMemo(
    () => ({ activeId, itemIds, orientation }),
    [activeId, itemIds, orientation],
  );

  return (
    <SortableRootContext value={context}>
      <DndContext
        id={id}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={ORIENTATION_CONFIG[orientation].modifiers}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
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
    <SortableContext items={itemIds} strategy={ORIENTATION_CONFIG[orientation].strategy}>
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
  disabled?: boolean;
};

const SortableItem = ({ value, disabled = false, render, style, ...props }: SortableItemProps) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ disabled, id: value });

  const itemContext = React.useMemo(
    () => ({ attributes, isDragging, listeners, setActivatorNodeRef }),
    [attributes, isDragging, listeners, setActivatorNodeRef],
  );

  const element = useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(isDragging && "opacity-50", disabled && "pointer-events-none opacity-50"),
        style: { transform: CSS.Translate.toString(transform), transition, ...style },
      },
      props,
    ),
    ref: setNodeRef,
    render,
    state: { disabled, dragging: isDragging, slot: "sortable-item" },
  });

  return <SortableItemContext value={itemContext}>{element}</SortableItemContext>;
};

const SortableItemHandle = ({
  className,
  render,
  ...props
}: useRender.ComponentProps<"button">) => {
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
  const { activeId, orientation } = useSortableRootContext("SortableOverlay");
  const isHydrated = useIsHydrated();

  if (!isHydrated) {
    return null;
  }

  return createPortal(
    <DragOverlay
      dropAnimation={DROP_ANIMATION}
      modifiers={ORIENTATION_CONFIG[orientation].modifiers}
      className="cursor-grabbing"
    >
      {activeId === null ? null : children}
    </DragOverlay>,
    document.body,
  );
};

export { Sortable, SortableContent, SortableItem, SortableItemHandle, SortableOverlay };
export type { SortableProps };
