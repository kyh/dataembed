"use client";

type Criterion = {
  id: string;
  label: string;
  description: string | null;
  metadata: Record<string, unknown>;
};

type PreviewResult = {
  id: string;
  values: Record<string, string>;
};

type PreviewTableProps = {
  criteria: Criterion[];
  results: PreviewResult[];
  isLoading: boolean;
};

export const PreviewTable = ({
  criteria,
  results,
  isLoading,
}: PreviewTableProps) => {
  const hasResults = results.length > 0;

  return (
    <div className="border-base-800 bg-base-900/80 overflow-hidden rounded-lg border">
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-base-800 bg-base-950/40 border-b">
              {criteria.map((criterion) => {
                const color =
                  typeof criterion.metadata.color === "string"
                    ? criterion.metadata.color
                    : "#3B82F6";
                return (
                  <th
                    key={criterion.id}
                    className="text-base-300 px-4 py-3 text-left text-xs font-medium"
                  >
                    <div className="flex items-center gap-2">
                      <div
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                      {criterion.label}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              // Skeleton rows
              Array.from({ length: 5 }).map((_, rowIndex) => (
                <tr
                  key={`skeleton-${rowIndex}`}
                  className="border-base-800/50 border-b"
                >
                  {criteria.map((criterion) => (
                    <td key={criterion.id} className="px-4 py-3">
                      <div className="bg-base-800 h-4 w-full animate-pulse rounded" />
                    </td>
                  ))}
                </tr>
              ))
            ) : hasResults ? (
              results.map((result) => (
                <tr
                  key={result.id}
                  className="border-base-800/50 hover:bg-base-800/20 border-b"
                >
                  {criteria.map((criterion) => (
                    <td
                      key={criterion.id}
                      className="px-4 py-3 text-sm text-white"
                    >
                      {result.values[criterion.label] ?? "-"}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              // Empty state
              <tr>
                <td
                  colSpan={criteria.length}
                  className="px-4 py-12 text-center"
                >
                  <p className="text-base-400 text-sm">
                    Click "Start search" to generate results
                  </p>
                  <p className="text-base-500 mt-1 text-xs">
                    Results will appear here based on your criteria
                  </p>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
