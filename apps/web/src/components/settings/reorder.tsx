"use client";

import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";

import { refusalReasonOf } from "@repo/contract/error-data";
import { showError } from "@/lib/show-error";

/** Items `ids` doesn't name go after, as they were. */
export const inOrder = <Item extends { id: string }>(
  items: readonly Item[],
  ids: readonly string[],
): Item[] => {
  const rank = new Map(ids.map((id, index) => [id, index]));
  return items.toSorted((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
};

export const moved = (ids: readonly string[], from: number, to: number) => {
  const next = [...ids];
  const [id] = next.splice(from, 1);
  if (id !== undefined) {
    next.splice(to, 0, id);
  }
  return next;
};

/**
 * A reorder names the whole list, so it's refused (`list-changed`) when the list changed elsewhere
 * since; either way the list is read again, and the next move starts from it.
 */
export const reorderOptions = (changedMessage: string) =>
  ({
    meta: { errorToast: false },
    onError: (error: Error) => {
      showError(refusalReasonOf(error) === "list-changed" ? changedMessage : error);
    },
  }) as const;

/**
 * Moves `ids[index]` one place up or down. Off while a move saves (the list shows its new order
 * meanwhile), so two whole-list moves never race.
 */
export const ReorderArrows = ({
  ids,
  index,
  label,
  onMove,
  pending,
}: {
  ids: readonly string[];
  index: number;
  label: string;
  onMove: (order: string[]) => void;
  pending: boolean;
}) => (
  <div className="flex">
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`Move ${label} up`}
      disabled={pending || index === 0}
      onClick={() => onMove(moved(ids, index, index - 1))}
    >
      <ArrowUpIcon />
    </Button>
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`Move ${label} down`}
      disabled={pending || index === ids.length - 1}
      onClick={() => onMove(moved(ids, index, index + 1))}
    >
      <ArrowDownIcon />
    </Button>
  </div>
);
