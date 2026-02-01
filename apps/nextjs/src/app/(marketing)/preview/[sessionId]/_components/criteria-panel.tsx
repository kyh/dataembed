"use client";

import { Button } from "@/app/(marketing)/_components/button";

type Criterion = {
  id: string;
  label: string;
  description: string | null;
  metadata: Record<string, unknown>;
};

type CriteriaPanelProps = {
  originalQuery: string;
  criteria: Criterion[];
  onStartSearch: () => void;
  isSearching: boolean;
};

export const CriteriaPanel = ({
  originalQuery,
  criteria,
  onStartSearch,
  isSearching,
}: CriteriaPanelProps) => {
  return (
    <div className="border-base-800 bg-base-900/80 flex h-full flex-col rounded-lg border p-4">
      <div className="mb-4">
        <h2 className="text-base-300 text-sm font-medium">Original Query</h2>
        <p className="mt-1 text-sm text-white">{originalQuery}</p>
      </div>

      <div className="mb-4 flex-1">
        <h2 className="text-base-300 text-sm font-medium">
          Criteria ({criteria.length})
        </h2>
        <div className="mt-2 space-y-2">
          {criteria.map((criterion) => {
            const color =
              typeof criterion.metadata.color === "string"
                ? criterion.metadata.color
                : "#3B82F6";
            return (
              <div
                key={criterion.id}
                className="border-base-800 bg-base-950/40 flex items-start gap-2 rounded border p-2"
              >
                <div
                  className="mt-1 size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: color }}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-white">
                    {criterion.label}
                  </p>
                  {criterion.description ? (
                    <p className="text-base-400 text-xs">
                      {criterion.description}
                    </p>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="border-base-800 space-y-2 border-t pt-4">
        <Button size="xs" variant="muted" className="w-full" disabled>
          Add Criteria
        </Button>
        <Button
          size="xs"
          variant="alternative"
          className="w-full"
          onClick={onStartSearch}
          disabled={isSearching}
        >
          {isSearching ? "Searching..." : "Start search"}
        </Button>
      </div>
    </div>
  );
};
