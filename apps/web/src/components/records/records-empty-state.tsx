"use client";

import type { DataObject } from "@repo/contract/object/object-schema";
import { Button } from "@repo/ui/components/button";

interface RecordsEmptyStateProps {
  filtered: boolean;
  object: DataObject;
  onClearFilters: () => void;
}

/** What the table shows once every row is loaded and none came back: "no matches" or "nothing yet". */
export const RecordsEmptyState = ({ filtered, object, onClearFilters }: RecordsEmptyStateProps) => {
  const plural = object.labelPlural.toLowerCase();

  return (
    <div className="flex flex-col items-center gap-2">
      <span>{filtered ? `No ${plural} match this view.` : `No ${plural} yet.`}</span>
      {filtered ? (
        <Button variant="secondary" size="xs" onClick={onClearFilters}>
          Clear filters
        </Button>
      ) : null}
    </div>
  );
};
