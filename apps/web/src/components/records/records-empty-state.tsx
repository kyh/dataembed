"use client";

import { Button } from "@repo/ui/components/button";

import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { ReadFallback } from "@/components/app/read-fallback";

interface RecordsEmptyStateProps {
  filtered: boolean;
  object: CrmObject;
  onClearFilters: () => void;
  /** The grid's rows. */
  read: ReadState<unknown>;
}

/** What the table shows with no rows: why they didn't load, "no matches", or "nothing yet". */
export const RecordsEmptyState = ({
  filtered,
  object,
  onClearFilters,
  read,
}: RecordsEmptyStateProps) => {
  switch (read.kind) {
    case "loading": {
      // The grid draws its own skeleton.
      return null;
    }
    case "unavailable":
    case "failed": {
      return <ReadFallback read={read} />;
    }
    case "ready": {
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
    }
    default: {
      return read satisfies never;
    }
  }
};
