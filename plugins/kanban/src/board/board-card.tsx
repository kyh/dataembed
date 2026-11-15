"use client";

import { memo, useEffect, useRef } from "react";
import { EllipsisIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { KanbanItem, KanbanItemHandle } from "@repo/ui/components/kanban";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { recordHref } from "@repo/contract/workspace/workspace-paths";
import { FieldValue, RecordLink, useHost } from "@repo/plugin-sdk/app";
import type { FieldValueContext } from "@repo/plugin-sdk/contributions/field-type-app";

import type { BoardColumn } from "./columns";
import { columnKeyOf } from "./columns";
import type { BoardMoveFocus } from "./move-focus";

const isEmpty = (value: RecordRow["values"][string] | undefined) =>
  value === undefined || value === null || value === "";

interface BoardCardProps {
  card: RecordRow;
  columns: readonly BoardColumn[];
  context: FieldValueContext;
  current: BoardColumn;
  fields: readonly Attribute[];
  movable: boolean;
  moveFocus: BoardMoveFocus;
  /** Stable while the board's data holds, so a drag or an announcement re-renders no card. */
  onMove: (recordId: string, column: BoardColumn) => void;
  title: string;
}

// The whole card drags by a button underneath its content, which takes the keyboard: Space picks
// it up, the arrows move it, Space drops it.
const BoardCardBody = ({
  card,
  columns,
  context,
  current,
  fields,
  movable,
  moveFocus,
  onMove,
  title,
}: BoardCardProps) => {
  const { navigate, slug } = useHost();
  const { object } = context;
  const menu = useRef<HTMLButtonElement>(null);
  const others = columns.filter((column) => column.value !== current.value);
  const canMove = movable && others.length > 0;
  const canOpen = object.primaryKey !== null;
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus: the card a "Move to" moved gives its menu focus as it mounts in its new column (`moveFocus`); the handler that moved it ran before this menu was there
  useEffect(() => {
    moveFocus.cardMounted(card.id, menu.current);
  }, [card.id, moveFocus]);
  return (
    <KanbanItem
      render={<li />}
      value={card.id}
      className="group/card relative rounded-lg border bg-card text-sm shadow-xs"
    >
      <KanbanItemHandle
        aria-label={movable ? `Move ${title}` : title}
        disabled={!movable}
        className="absolute inset-0 rounded-lg focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-100"
      />
      <div className="pointer-events-none relative flex flex-col gap-1.5 p-2.5">
        <div className="flex items-start gap-1">
          <RecordLink
            object={object}
            recordId={card.id}
            className="pointer-events-auto min-w-0 truncate font-medium hover:underline"
          >
            {title}
          </RecordLink>
          {canMove || canOpen ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                ref={menu}
                aria-label={`${title} options`}
                className="pointer-events-auto -my-0.5 ml-auto flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-100 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 md:opacity-0 md:group-hover/card:opacity-100 md:focus-visible:opacity-100 md:aria-expanded:opacity-100"
              >
                <EllipsisIcon className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger disabled={!canMove}>Move to</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {others.map((column) => (
                      <DropdownMenuItem
                        key={columnKeyOf(column)}
                        onClick={() => onMove(card.id, column)}
                      >
                        {column.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                {canOpen ? (
                  <DropdownMenuItem
                    onClick={() => navigate(recordHref(slug, object.slug, card.id))}
                  >
                    Open
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
        {fields.map((attribute) =>
          isEmpty(card.values[attribute.id]) ? null : (
            <div key={attribute.id} className="flex min-w-0 items-baseline gap-2 text-xs">
              <span className="shrink-0 text-muted-foreground">{attribute.label}</span>
              <div className="pointer-events-auto min-w-0 truncate">
                <FieldValue
                  compact
                  attribute={attribute}
                  context={context}
                  recordId={card.id}
                  value={card.values[attribute.id]}
                />
              </div>
            </div>
          ),
        )}
      </div>
    </KanbanItem>
  );
};

export const BoardCard = memo(BoardCardBody);

export const CardPreview = ({ title }: { title: string }) => (
  <div className="w-64 rounded-lg border bg-card p-2.5 text-sm font-medium shadow-lg">{title}</div>
);
