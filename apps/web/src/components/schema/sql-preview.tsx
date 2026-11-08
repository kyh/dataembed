"use client";

import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { cn } from "cn";
import { FieldError } from "@repo/ui/components/field";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useDebouncedValue } from "@repo/ui/hooks/use-debounced-value";

import type { schemaChangeInput } from "@repo/contract/schema/schema-op-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/** A schema change as a form drafts it: `schema.preview`'s and `schema.change`'s input. */
export type SchemaChange = z.input<typeof schemaChangeInput>;

/** The statements a schema change runs, in order, each ending in `;`. */
export const SqlPreview = ({
  className,
  statements,
}: {
  className?: string;
  statements: readonly string[];
}) => (
  <pre
    className={cn(
      "max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed",
      className,
    )}
  >
    {statements.map((statement) => `${statement};`).join("\n\n")}
  </pre>
);

/**
 * What applying `change` would run, once the draft stopped changing for a moment, and why it
 * would be refused (`refusal`: the source doesn't allow schema changes). `change` is null while
 * the draft isn't a change yet.
 */
export const useSchemaPreview = (change: SchemaChange | null) => {
  const workspace = useWorkspaceSlug();
  // Compared as text: a form builds a new object on every render.
  const text = change === null ? null : JSON.stringify(change);
  const settledText = useDebouncedValue(text, 300);
  const settled = change !== null && settledText === text ? change : null;
  return useQuery({
    ...orpc.schema.preview.queryOptions({
      input: settled === null ? skipToken : { ...settled, workspace },
    }),
    placeholderData: keepPreviousData,
  });
};

/**
 * A schema change's preview, as a form shows it under its fields: the statements, or why they
 * can't run (the draft's problem, or the source's refusal).
 */
export const SchemaPreviewPanel = ({
  preview,
}: {
  preview: ReturnType<typeof useSchemaPreview>;
}) => {
  if (preview.error) {
    return <FieldError>{preview.error.message}</FieldError>;
  }
  if (!preview.data) {
    return preview.isFetching ? <Skeleton className="h-16 w-full" /> : null;
  }
  return (
    <div className={cn("flex flex-col gap-1.5", preview.isPlaceholderData && "opacity-60")}>
      <p className="text-xs font-medium text-muted-foreground">Runs on the database</p>
      <SqlPreview statements={preview.data.statements} />
      {preview.data.refusal === null ? null : <FieldError>{preview.data.refusal}</FieldError>}
    </div>
  );
};
