"use client";

import type { schemaAlterResultSchema } from "@repo/contract/schema/schema-alter-schema";
import type { SchemaChangeResult } from "@repo/contract/schema/schema-change-schema";
import { FieldError } from "@repo/ui/components/field";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useDebouncedValue } from "@tanstack/react-pacer";
import type { UseMutationOptions } from "@tanstack/react-query";
import { keepPreviousData, skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type { z } from "zod";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import type {
  ReadySchemaPreview,
  SchemaAlter,
  SchemaChange,
  SchemaChangeOutcome,
  SchemaPreviewState,
} from "./schema-change-state.ts";
import {
  applyInputOf,
  applyRefusalOf,
  failedOutcomeOf,
  previewStateOf,
} from "./schema-change-state.ts";

const SETTLE_MS = 300;

const useSettled = <Change,>(change: Change | null) => {
  const text = change === null ? null : JSON.stringify(change);
  const [settledText] = useDebouncedValue(text, { wait: SETTLE_MS });

  return change !== null && settledText === text ? change : null;
};

/** Debounced: a change is checked once the form stops changing. */
export const useSchemaPreview = (change: SchemaChange | null) => {
  const workspace = useWorkspaceSlug();
  const settled = useSettled(change);

  const answer = useQuery({
    ...orpc.schema.preview.queryOptions({
      input: settled === null ? skipToken : { ...settled, workspace },
    }),
    placeholderData: keepPreviousData,
  });

  return previewStateOf(change, settled, answer);
};

/** Debounced like `useSchemaPreview`, for an alter. */
export const useAlterPreview = (alter: SchemaAlter | null) => {
  const workspace = useWorkspaceSlug();
  const settled = useSettled(alter);

  const answer = useQuery({
    ...orpc.schema.previewAlter.queryOptions({
      input: settled === null ? skipToken : { ...settled, workspace },
    }),
    placeholderData: keepPreviousData,
  });

  return previewStateOf(alter, settled, answer);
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
    <FieldError>{refusal}</FieldError>
  </div>
);

export const SchemaPreviewPanel = <Change,>({
  preview,
}: {
  preview: SchemaPreviewState<Change>;
}) => {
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

const useSchemaApply = <Change extends object, Result>(
  options: UseMutationOptions<Result, Error, Change & { workspace: string }>,
) => {
  const workspace = useWorkspaceSlug();
  const mutation = useMutation(options);

  const apply = async (ready: ReadySchemaPreview<Change>) => {
    try {
      return {
        kind: "applied",
        result: await mutation.mutateAsync(applyInputOf(ready, workspace)),
      } satisfies SchemaChangeOutcome<Result>;
    } catch (error) {
      return failedOutcomeOf(error);
    }
  };

  return {
    apply,
    applying: mutation.isPending,
    refusalOf: (preview: SchemaPreviewState<Change>) =>
      applyRefusalOf(mutation, preview, workspace),
    reset: mutation.reset,
  };
};

/**
 * Runs only a ready preview's change: the one whose SQL the person was shown. Called before the
 * form, whose submit gets the preview as its meta (`SchemaSubmitMeta`).
 */
export const useSchemaChange = () =>
  useSchemaApply<SchemaChange, SchemaChangeResult>(
    orpc.schema.change.mutationOptions({ meta: { errorToast: false } }),
  );

/** Runs only a ready alter preview's ops, as `useSchemaChange` does a change. */
export const useSchemaAlter = () =>
  useSchemaApply<SchemaAlter, z.infer<typeof schemaAlterResultSchema>>(
    orpc.schema.alter.mutationOptions({ meta: { errorToast: false } }),
  );
