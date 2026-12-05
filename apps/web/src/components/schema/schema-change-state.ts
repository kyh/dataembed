import { refusalReasonOf } from "@repo/contract/error-data";
import type { schemaAlterInput } from "@repo/contract/schema/schema-alter-schema";
import type {
  changeSchemaInput,
  SchemaChangeResult,
  SchemaPreview,
} from "@repo/contract/schema/schema-change-schema";
import type { z } from "zod";

export type SchemaChange = z.input<typeof changeSchemaInput>;

export type SchemaAlter = z.input<typeof schemaAlterInput>;

/** One state drives the preview and the button, so they can't disagree. */
export type SchemaPreviewState<Change = SchemaChange> =
  | { kind: "incomplete" }
  | { kind: "checking"; previous: SchemaPreview | null }
  | { kind: "failed"; message: string }
  | { kind: "refused"; refusal: string; statements: readonly string[] }
  | { change: Change; kind: "ready"; statements: readonly string[] };

export type ReadySchemaPreview<Change = SchemaChange> = Extract<
  SchemaPreviewState<Change>,
  { kind: "ready" }
>;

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
export const previewStateOf = <Change>(
  change: Change | null,
  settled: Change | null,
  { data, error, isPlaceholderData }: PreviewAnswer,
) => {
  if (change === null) {
    return { kind: "incomplete" } satisfies SchemaPreviewState<Change>;
  }

  if (settled === null || isPlaceholderData) {
    return { kind: "checking", previous: data ?? null } satisfies SchemaPreviewState<Change>;
  }

  if (error !== null) {
    return { kind: "failed", message: error.message } satisfies SchemaPreviewState<Change>;
  }

  if (data === undefined) {
    return { kind: "checking", previous: null } satisfies SchemaPreviewState<Change>;
  }

  return (
    data.refusal === null
      ? { change: settled, kind: "ready", statements: data.statements }
      : { kind: "refused", refusal: data.refusal, statements: data.statements }
  ) satisfies SchemaPreviewState<Change>;
};

export type SchemaChangeOutcome<Result = SchemaChangeResult> =
  | { kind: "applied"; result: Result }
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

/** What applying a ready preview sends: the very change its statements are for. */
export const applyInputOf = <Change extends object>(
  ready: ReadySchemaPreview<Change>,
  workspace: string,
) => ({ ...ready.change, workspace });

interface ApplyAttempt {
  error: Error | null;
  variables: unknown;
}

/**
 * The last attempt's refusal, only while the preview shows the change it was for: an edit clears
 * it. A change that ran wasn't refused.
 */
export const applyRefusalOf = <Change extends object>(
  { error, variables }: ApplyAttempt,
  preview: SchemaPreviewState<Change>,
  workspace: string,
) =>
  error === null ||
  failedOutcomeOf(error).kind === "ran" ||
  preview.kind !== "ready" ||
  JSON.stringify(applyInputOf(preview, workspace)) !== JSON.stringify(variables)
    ? null
    : error.message;
