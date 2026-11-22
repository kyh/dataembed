import type { z } from "zod";

import { refusalReasonOf } from "@repo/contract/error-data";
import type {
  schemaChangeInput,
  SchemaChangeResult,
  SchemaPreview,
} from "@repo/contract/schema/schema-change-schema";

export type SchemaChange = z.input<typeof schemaChangeInput>;

/** One state drives the preview and the button, so they can't disagree. */
export type SchemaPreviewState =
  | { kind: "incomplete" }
  | { kind: "checking"; previous: SchemaPreview | null }
  | { kind: "failed"; message: string }
  | { kind: "refused"; refusal: string; statements: readonly string[] }
  | { kind: "ready"; change: SchemaChange; statements: readonly string[] };

export type ReadySchemaPreview = Extract<SchemaPreviewState, { kind: "ready" }>;

/**
 * A form's `onSubmitMeta`: the preview checks the form's values, so it's read after the form and
 * handed to its submit.
 */
export interface SchemaSubmitMeta {
  preview: SchemaPreviewState;
}

export const NOTHING_PREVIEWED: SchemaSubmitMeta = { preview: { kind: "incomplete" } };

interface PreviewAnswer {
  data: SchemaPreview | undefined;
  error: Error | null;
  isPlaceholderData: boolean;
}

/** `settled` is `change` once the debounce lets it through, else null. */
export const previewStateOf = (
  change: SchemaChange | null,
  settled: SchemaChange | null,
  { data, error, isPlaceholderData }: PreviewAnswer,
) => {
  if (change === null) {
    return { kind: "incomplete" } satisfies SchemaPreviewState;
  }

  if (settled === null || isPlaceholderData) {
    return { kind: "checking", previous: data ?? null } satisfies SchemaPreviewState;
  }

  if (error !== null) {
    return { kind: "failed", message: error.message } satisfies SchemaPreviewState;
  }

  if (data === undefined) {
    return { kind: "checking", previous: null } satisfies SchemaPreviewState;
  }

  return (
    data.refusal === null
      ? { change: settled, kind: "ready", statements: data.statements }
      : { kind: "refused", refusal: data.refusal, statements: data.statements }
  ) satisfies SchemaPreviewState;
};

export type SchemaChangeOutcome =
  | { kind: "applied"; result: SchemaChangeResult }
  | { kind: "ran"; message: string }
  | { kind: "refused" };

/**
 * "ran" only by its reason: a change against a vanished table is PRECONDITION_FAILED too, with
 * nothing run.
 */
export const failedOutcomeOf = (cause: unknown) =>
  (refusalReasonOf(cause) === "schema-ran" && cause instanceof Error
    ? { kind: "ran", message: cause.message }
    : { kind: "refused" }) satisfies Exclude<SchemaChangeOutcome, { kind: "applied" }>;
