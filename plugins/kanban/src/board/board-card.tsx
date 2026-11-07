"use client";

import { useEffect, useRef } from "react";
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
import type { CrmObject } from "@repo/contract/object/object-schema";
import { recordHref } from "@repo/contract/record/record-schema";
import { FieldValue, RecordLink, useHost } from "@repo/plugin-sdk/app";
import type { FieldValueContext } from "@repo/plugin-sdk/contributions/field-type-app";

import type { BoardColumn } from "./columns";
import { columnKeyOf } from "./columns";
import type { MoveFocus } from "./move-focus";

const isEmpty = (value: RecordRow["values"][string] | undefined) =>
  value === undefined || value === null || value === "";

interface BoardCardProps {
  card: RecordRow;
  /** The other columns it can be moved to ("Move to"). */
  columns: readonly BoardColumn[];
  context: FieldValueContext;
  current: BoardColumn;
  fields: readonly Attribute[];
  /** False when its group-by field can't be changed here: it stays put. */
  movable: boolean;
  moveFocus: MoveFocus;
  object: CrmObject;
  onMove: (column: BoardColumn) => void;
  title: string;
}

/**
 * One card: its title (a link to the record), the fields the view shows, and a menu that moves it
 * to another column or opens it. The whole card drags (a button underneath its content, which
 * takes the keyboard: Space picks it up, the arrows move it, Space drops it).
 */
export const BoardCard = ({
  card,
  columns,
  context,
  current,
  fields,
  movable,
  moveFocus,
  object,
  onMove,
  title,
}: BoardCardProps) => {
  const { navigate, slug } = useHost();
  const menu = useRef<HTMLButtonElement>(null);
  const others = columns.filter((column) => column.value !== current.value);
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
            className="pointer-events-auto min-w-0 flex-1 truncate font-medium hover:underline"
          >
            {title}
          </RecordLink>
          <DropdownMenu>
            <DropdownMenuTrigger
              ref={menu}
              aria-label={`${title} options`}
              className="pointer-events-auto -my-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-100 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 md:opacity-0 md:group-hover/card:opacity-100 md:focus-visible:opacity-100 md:aria-expanded:opacity-100"
            >
              <EllipsisIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={!movable || others.length === 0}>
                  Move to
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {others.map((column) => (
                    <DropdownMenuItem key={columnKeyOf(column)} onClick={() => onMove(column)}>
                      {column.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem onClick={() => navigate(recordHref(slug, object.slug, card.id))}>
                Open
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {fields.map((attribute) =>
          isEmpty(card.values[attribute.id]) ? null : (
            <div key={attribute.id} className="flex min-w-0 items-baseline gap-2 text-xs">
              <span className="shrink-0 text-muted-foreground">{attribute.label}</span>
              <div className="pointer-events-auto min-w-0 flex-1 truncate">
                <FieldValue
                  compact
                  attribute={attribute}
                  context={context}
                  meta={card.cells[attribute.id] ?? null}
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

/** What follows the pointer while a card is dragged: its title. */
export const CardPreview = ({ title }: { title: string }) => (
  <div className="w-64 rounded-lg border bg-card p-2.5 text-sm font-medium shadow-lg">{title}</div>
);
