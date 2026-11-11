"use client";

import { keepPreviousData, skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { FieldError } from "@repo/ui/components/field";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useDebouncedValue } from "@repo/ui/hooks/use-debounced-value";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import type {
  ReadySchemaPreview,
  SchemaChange,
  SchemaChangeOutcome,
  SchemaPreviewState,
} from "./schema-change-state";
import { failedOutcomeOf, previewStateOf } from "./schema-change-state";

/** Debounced: a change is checked once the form stops changing. */
export const useSchemaPreview = (change: SchemaChange | null): SchemaPreviewState => {
  const workspace = useWorkspaceSlug();
  // Compared as text: a form builds a new object on every render.
  const text = change === null ? null : JSON.stringify(change);
  const settledText = useDebouncedValue(text, 300);
  const settled = change !== null && settledText === text ? change : null;
  const answer = useQuery({
    ...orpc.schema.preview.queryOptions({
      input: settled === null ? skipToken : { ...settled, workspace },
    }),
    placeholderData: keepPreviousData,
  });
  return previewStateOf(change, settled, answer);
};

const Statements = ({
  checking = false,
  refusal,
  statements,
}: {
  checking?: boolean;
  refusal: string | null;
  statements: readonly string[];
}) => (
  <div className={cn("flex flex-col gap-1.5", checking && "opacity-60")}>
    <p className="text-xs font-medium text-muted-foreground">
      {refusal === null ? "Runs on the database" : "Would run on the database"}
    </p>
    <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
      {statements.map((statement) => `${statement};`).join("\n\n")}
    </pre>
    {refusal === null ? null : <FieldError>{refusal}</FieldError>}
  </div>
);

export const SchemaPreviewPanel = ({ preview }: { preview: SchemaPreviewState }) => {
  switch (preview.kind) {
    case "incomplete": {
      return null;
    }
    case "checking": {
      const { previous } = preview;
      return previous === null ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <Statements checking refusal={previous.refusal} statements={previous.statements} />
      );
    }
    case "failed": {
      return <FieldError>{preview.message}</FieldError>;
    }
    case "refused": {
      return <Statements refusal={preview.refusal} statements={preview.statements} />;
    }
    case "ready": {
      return <Statements refusal={null} statements={preview.statements} />;
    }
    default: {
      return preview satisfies never;
    }
  }
};

/**
 * Runs only a ready preview's change: the one whose SQL the person was shown. Called before the
 * form, whose submit gets the preview as its meta (`SchemaSubmitMeta`).
 */
export const useSchemaChange = () => {
  const workspace = useWorkspaceSlug();
  const mutation = useMutation(orpc.schema.change.mutationOptions({ meta: { errorToast: false } }));
  const apply = async (ready: ReadySchemaPreview): Promise<SchemaChangeOutcome> => {
    try {
      return {
        kind: "applied",
        result: await mutation.mutateAsync({ ...ready.change, workspace }),
      };
    } catch (error) {
      return failedOutcomeOf(error);
    }
  };
  const { error, variables } = mutation;
  return {
    apply,
    /** Until its declared reads land too. */
    applying: mutation.isPending,
    /** The last apply's refusal, while `preview` is the change it sent; one that ran is done. */
    refusalOf: (preview: SchemaPreviewState) =>
      error === null ||
      failedOutcomeOf(error).kind === "ran" ||
      preview.kind !== "ready" ||
      JSON.stringify({ ...preview.change, workspace }) !== JSON.stringify(variables)
        ? null
        : error.message,
    reset: mutation.reset,
  };
};
