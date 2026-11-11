import type { z } from "zod";

import { refusalReasonOf } from "@repo/contract/error-data";
import type {
  schemaChangeInput,
  SchemaChangeResult,
  SchemaPreview,
} from "@repo/contract/schema/schema-op-schema";

export type SchemaChange = z.input<typeof schemaChangeInput>;

/** One state drives the preview and the button, so they can't disagree. */
export type SchemaPreviewState =
  /** The form doesn't make a change yet. */
  | { kind: "incomplete" }
  /** Debouncing, or a first fetch or a placeholder in flight. */
  | { kind: "checking"; previous: SchemaPreview | null }
  | { kind: "failed"; message: string }
  | { kind: "refused"; refusal: string; statements: readonly string[] }
  /** `change` is the one these statements are for: the only one a submit may run. */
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
): SchemaPreviewState => {
  if (change === null) {
    return { kind: "incomplete" };
  }
  if (settled === null || isPlaceholderData) {
    return { kind: "checking", previous: data ?? null };
  }
  if (error !== null) {
    return { kind: "failed", message: error.message };
  }
  if (data === undefined) {
    return { kind: "checking", previous: null };
  }
  return data.refusal === null
    ? { change: settled, kind: "ready", statements: data.statements }
    : { kind: "refused", refusal: data.refusal, statements: data.statements };
};

export type SchemaChangeOutcome =
  | { kind: "applied"; result: SchemaChangeResult }
  /** Its SQL ran but its fields weren't set up: the form is done, the change stands. */
  | { kind: "ran"; message: string }
  /**
   * The refusal shows on the form. Nothing ran, or with a lost COMMIT (`may-have-saved`) it may
   * have: trying again is safe, since a table or column made already refuses it.
   */
  | { kind: "refused" };

/**
 * "ran" only by its reason: a change against a vanished table is PRECONDITION_FAILED too, with
 * nothing run.
 */
export const failedOutcomeOf = (
  cause: unknown,
): Exclude<SchemaChangeOutcome, { kind: "applied" }> =>
  refusalReasonOf(cause) === "schema-ran" && cause instanceof Error
    ? { kind: "ran", message: cause.message }
    : { kind: "refused" };
