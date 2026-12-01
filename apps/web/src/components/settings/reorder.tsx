"use client";

import { Button } from "@repo/ui/components/button";
import { arrayMove } from "@repo/ui/components/sortable";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";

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
  ids: string[];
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
      onClick={() => {
        onMove(arrayMove(ids, index, index - 1));
      }}
    >
      <ArrowUpIcon />
    </Button>
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`Move ${label} down`}
      disabled={pending || index === ids.length - 1}
      onClick={() => {
        onMove(arrayMove(ids, index, index + 1));
      }}
    >
      <ArrowDownIcon />
    </Button>
  </div>
);
