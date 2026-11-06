"use client";

import { Button } from "@repo/ui/components/button";

import type { CrmObject } from "@repo/contract/object/object-schema";

interface RecordsEmptyStateProps {
  error: Error | null;
  filtered: boolean;
  object: CrmObject;
  onClearFilters: () => void;
}

/** What the table shows with no rows: the load error, "no matches", or "nothing yet". */
export const RecordsEmptyState = ({
  error,
  filtered,
  object,
  onClearFilters,
}: RecordsEmptyStateProps) => {
  if (error) {
    return <span className="text-destructive">{error.message}</span>;
  }
  const plural = object.labelPlural.toLowerCase();
  return (
    <div className="flex flex-col items-center gap-2">
      <span>{filtered ? `No ${plural} match this view.` : `No ${plural} yet.`}</span>
      {filtered ? (
        <Button variant="outline" size="xs" onClick={onClearFilters}>
          Clear filters
        </Button>
      ) : null}
    </div>
  );
};
