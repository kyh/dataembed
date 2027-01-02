"use client";

import { textAt } from "@repo/contract/plugin/spec-rows";
import { isRowsProcedure } from "@repo/contract/plugin/ui-spec";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Skeleton } from "@repo/ui/components/skeleton";

import { ReadFallback } from "#/components/app/read-fallback.tsx";

import { useBoundRows } from "./use-bound-rows.ts";
import { useBindings } from "./use-spec-data.ts";

const PREVIEW_ROWS = 5;

const shownInput = (input: JsonObject) =>
  Object.fromEntries(
    Object.entries(input).filter(([name]) => name !== "workspace" && name !== "sql"),
  );

const RowsPreview = ({ bindingKey }: { bindingKey: string }) => {
  const read = useBoundRows(bindingKey);

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={<Skeleton className="h-16 w-full" />} />;
  }

  if (read.data === null) {
    return <p className="text-xs text-muted-foreground">Not read: Compare is off.</p>;
  }

  const { columns, rows } = read.data;

  return (
    <div className="flex flex-col gap-1">
      <div className="scroll-cue-x overflow-x-auto raised">
        <table className="w-full text-xs">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              {columns.map((column) => (
                <th key={column} className="px-2 py-1 text-left font-medium whitespace-nowrap">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, PREVIEW_ROWS).map((row, at) => (
              <tr key={at} className="border-t">
                {columns.map((column) => (
                  <td key={column} className="px-2 py-1 whitespace-nowrap tabular-nums">
                    {textAt(row, column)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {rows.length > PREVIEW_ROWS
          ? `First ${PREVIEW_ROWS} of ${rows.length} rows`
          : `${rows.length} ${rows.length === 1 ? "row" : "rows"}`}
      </p>
    </div>
  );
};

const BindingSource = ({ bindingKey }: { bindingKey: string }) => {
  const binding = useBindings()(bindingKey);

  return (
    <section className="flex flex-col gap-2">
      <header className="flex items-baseline gap-2">
        <h3 className="font-mono text-sm font-medium">{bindingKey}</h3>
        {binding.status === "readable" ? (
          <span className="font-mono text-xs text-muted-foreground">{binding.procedure}</span>
        ) : null}
      </header>
      {binding.status === "unavailable" ? (
        <p className="text-sm text-muted-foreground">{binding.reason}</p>
      ) : null}
      {binding.status === "off" ? (
        <p className="text-sm text-muted-foreground">
          It reads the period before, and Compare is off.
        </p>
      ) : null}
      {binding.status === "readable" ? (
        <>
          {binding.input.sql !== undefined && isText(binding.input.sql) ? (
            <pre className="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">
              {binding.input.sql}
            </pre>
          ) : null}
          <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">
            {JSON.stringify(shownInput(binding.input), null, 2)}
          </pre>
          {isRowsProcedure(binding.procedure) ? <RowsPreview bindingKey={bindingKey} /> : null}
        </>
      ) : null}
    </section>
  );
};

/**
 * Where a node's numbers come from: each binding it reads, with the call and the input it was read
 * with (filters and params filled in), and the first rows it answered.
 */
export const SpecSourceDialog = ({
  bindingKeys,
  name,
  onOpenChange,
  open,
}: {
  bindingKeys: readonly string[];
  name: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Where {name} comes from</DialogTitle>
        <DialogDescription>The reads it shows, as this page made them for you.</DialogDescription>
      </DialogHeader>
      <div className="flex max-h-[70vh] flex-col gap-5 overflow-y-auto">
        {bindingKeys.map((key) => (
          <BindingSource key={key} bindingKey={key} />
        ))}
      </div>
    </DialogContent>
  </Dialog>
);
