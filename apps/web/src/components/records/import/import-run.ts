// A file's rows go to records.import a batch at a time, each all or none: a check, then an import of
// exactly what it checked. A batch that lands is counted even when the run was stopped.
import { ORPCError } from "@orpc/client";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { failureOf } from "@repo/contract/failure";
import type {
  ImportConflictPolicy,
  ImportCounts,
  ImportFailure,
  ImportRecordsInput,
  ImportResult,
} from "@repo/contract/record/import-schema";
import { importRefusedData, MAX_IMPORT_ROWS } from "@repo/contract/record/import-schema";
import { utf8Length } from "@repo/contract/text";

export type ImportMode = "check" | "import";

/** `index`: the row's place in the file, so a failure names the file's line, subsets too. */
export interface ImportRow {
  index: number;
  values: JsonObject;
}

/** A row's line in the file, whose first line is the header. */
export const lineOf = (index: number) => index + 2;

export interface LineSpan {
  from: number;
  to: number;
}

export const lineSpanText = ({ from, to }: LineSpan) =>
  from === to ? `Line ${from}` : `Lines ${from}–${to}`;

export interface ImportOptions {
  /** The fields a row finds its record by; the object's key when left out. */
  match?: string[];
  onConflict: ImportConflictPolicy;
}

export interface ImportRequest<M extends ImportMode = ImportMode> {
  mode: M;
  object: string;
  options: ImportOptions;
  rows: readonly ImportRow[];
}

export interface ImportWritten extends ImportCounts {
  /** What `activity.undo` takes to put back what the import updated. */
  activityIds: readonly string[];
}

export type ImportRun =
  | { phase: "idle" }
  | { done: number; phase: "checking"; total: number }
  | { done: number; phase: "importing"; stopping: boolean; total: number }
  /** `next`: the import the check vouches for, or null when it can't vouch for any. */
  | {
      failed: number;
      failures: readonly ImportFailure[];
      next: ImportRequest<"import"> | null;
      phase: "checked";
      would: ImportCounts;
    }
  | { message: string; phase: "checkFailed" }
  | { phase: "imported"; written: ImportWritten }
  /** `rest`: never empty, a check of the rows the import didn't reach. */
  | { phase: "importStopped"; rest: ImportRequest<"check">; written: ImportWritten }
  /** `written`: the batches before the refused one, which wrote nothing; `rest` starts at it. */
  | {
      index: number | null;
      message: string;
      phase: "importFailed";
      rest: ImportRequest<"check">;
      written: ImportWritten;
    }
  /**
   * A batch's COMMIT got no answer, so its `lines` may be in the table: `rest` checks only the rows
   * after it (null when it was the last), since a check can't tell whether a row without its key
   * landed and would vouch for adding it again.
   */
  | {
      lines: LineSpan;
      phase: "importUnconfirmed";
      rest: ImportRequest<"check"> | null;
      written: ImportWritten;
    };

export type SettledImportRun = Exclude<ImportRun, { phase: "checking" | "importing" }>;

/** An import that ended before its last batch landed. */
export type PartialImport = Extract<
  SettledImportRun,
  { phase: "importFailed" | "importStopped" | "importUnconfirmed" }
>;

interface ImportIo {
  call: (input: ImportRecordsInput) => Promise<ImportResult>;
  onProgress: (run: ImportRun) => void;
  signal: AbortSignal;
}

type Batch = readonly [ImportRow, ...ImportRow[]];

interface FailedBatch {
  at: number;
  batch: Batch;
  batches: readonly Batch[];
  request: ImportRequest;
  written: ImportWritten;
}

interface Checked {
  failed: number;
  failures: readonly ImportFailure[];
  would: ImportCounts;
}

/** A batch's rows as JSON stay under this, well within what a request may carry. */
const MAX_BATCH_BYTES = 1_000_000;

const NO_COUNTS: ImportCounts = { inserted: 0, skipped: 0, updated: 0 };

/** A row bigger than MAX_BATCH_BYTES goes alone. */
const batchesOf = (rows: readonly ImportRow[]): Batch[] => {
  const batches: Batch[] = [];
  let current: [ImportRow, ...ImportRow[]] | null = null;
  let bytes = 0;
  for (const row of rows) {
    const size = utf8Length(JSON.stringify(row.values)) + 1;
    if (current === null || current.length === MAX_IMPORT_ROWS || bytes + size > MAX_BATCH_BYTES) {
      if (current) {
        batches.push(current);
      }
      current = [row];
      bytes = size;
    } else {
      current.push(row);
      bytes += size;
    }
  }
  if (current) {
    batches.push(current);
  }
  return batches;
};

const inputOf = (request: ImportRequest, batch: Batch): ImportRecordsInput => ({
  dryRun: request.mode === "check",
  match: request.options.match,
  object: request.object,
  onConflict: request.options.onConflict,
  rows: batch.map((row) => row.values),
});

const addCounts = (sum: ImportCounts, counts: ImportCounts): ImportCounts => ({
  inserted: sum.inserted + counts.inserted,
  skipped: sum.skipped + counts.skipped,
  updated: sum.updated + counts.updated,
});

/** The server numbers a batch's rows from 0; one outside the batch can't name a line. */
const fileIndexOf = (batch: Batch, index: number) => batch[index]?.index ?? null;

const foldCheck = (
  checked: Checked,
  batch: Batch,
  result: Extract<ImportResult, { dryRun: true }>,
): Checked => ({
  failed: checked.failed + result.failed,
  failures: [
    ...checked.failures,
    ...result.failures.flatMap((failure) => {
      const index = fileIndexOf(batch, failure.index);
      return index === null ? [] : [{ ...failure, index }];
    }),
  ],
  would: addCounts(checked.would, result),
});

const foldWrite = (
  written: ImportWritten,
  result: Extract<ImportResult, { dryRun: false }>,
): ImportWritten => ({
  ...addCounts(written, result),
  activityIds: [...written.activityIds, ...result.activityIds],
});

const linesOf = ([first, ...more]: Batch): LineSpan => ({
  from: lineOf(first.index),
  to: lineOf((more.at(-1) ?? first).index),
});

/** Every row when none fails; the passing rows when every failing one is listed. */
const nextOf = (request: ImportRequest, checked: Checked): ImportRequest<"import"> | null => {
  if (checked.failed > 0 && checked.failed !== checked.failures.length) {
    return null;
  }
  const failing = new Set(checked.failures.map((failure) => failure.index));
  const rows = request.rows.filter((row) => !failing.has(row.index));
  return rows.length > 0 ? { ...request, mode: "import", rows } : null;
};

const restOf = (
  request: ImportRequest,
  batches: readonly Batch[],
  from: number,
): ImportRequest<"check"> => ({ ...request, mode: "check", rows: batches.slice(from).flat() });

const failedAt = (
  cause: unknown,
  { at, batch, batches, request, written }: FailedBatch,
): PartialImport => {
  if (failureOf(cause).kind === "unconfirmed") {
    const rest = restOf(request, batches, at + 1);
    return {
      lines: linesOf(batch),
      phase: "importUnconfirmed",
      rest: rest.rows.length > 0 ? rest : null,
      written,
    };
  }
  const refused = cause instanceof ORPCError ? importRefusedData.safeParse(cause.data) : null;
  return {
    index: refused?.success ? fileIndexOf(batch, refused.data.index) : null,
    message: cause instanceof Error ? cause.message : "The import failed.",
    phase: "importFailed",
    rest: restOf(request, batches, at),
    written,
  };
};

/**
 * The file rows a partial import sent that may be in the table now: every one its `rest` doesn't
 * hold. Whatever runs next leaves them out, or a row without its key is added twice.
 */
export const rowsSentBy = (request: ImportRequest, run: PartialImport): readonly number[] => {
  const left = new Set(run.rest?.rows.map((row) => row.index));
  return request.rows.flatMap((row) => (left.has(row.index) ? [] : [row.index]));
};

/** Settles once the run is stopped, so a check can drop the answer it waits for. */
const stoppedOf = (signal: AbortSignal) =>
  // oxlint-disable-next-line promise/avoid-new -- an event has no promise to return, and Promise.withResolvers is newer than Next's browser targets (and not in its polyfills)
  new Promise<null>((resolve) => {
    if (signal.aborted) {
      resolve(null);
    } else {
      signal.addEventListener("abort", () => resolve(null), { once: true });
    }
  });

const runCheck = async (
  request: ImportRequest,
  { call, onProgress, signal }: ImportIo,
): Promise<SettledImportRun> => {
  const total = request.rows.length;
  const stopped = stoppedOf(signal);
  let checked: Checked = { failed: 0, failures: [], would: NO_COUNTS };
  let done = 0;
  onProgress({ done, phase: "checking", total });
  for (const batch of batchesOf(request.rows)) {
    try {
      const result = await Promise.race([call(inputOf(request, batch)), stopped]);
      if (result === null) {
        return { phase: "idle" };
      }
      if (!result.dryRun) {
        return { message: "The check failed.", phase: "checkFailed" };
      }
      checked = foldCheck(checked, batch, result);
    } catch (error) {
      return {
        message: error instanceof Error ? error.message : "The check failed.",
        phase: "checkFailed",
      };
    }
    done += batch.length;
    if (done < total) {
      onProgress({ done, phase: "checking", total });
    }
  }
  return { ...checked, next: nextOf(request, checked), phase: "checked" };
};

const runWrite = async (
  request: ImportRequest,
  { call, onProgress, signal }: ImportIo,
): Promise<SettledImportRun> => {
  const batches = batchesOf(request.rows);
  const total = request.rows.length;
  let written: ImportWritten = { ...NO_COUNTS, activityIds: [] };
  let done = 0;
  const progress = () => onProgress({ done, phase: "importing", stopping: signal.aborted, total });
  progress();
  signal.addEventListener("abort", progress);
  try {
    for (const [at, batch] of batches.entries()) {
      if (signal.aborted) {
        return { phase: "importStopped", rest: restOf(request, batches, at), written };
      }
      try {
        const result = await call(inputOf(request, batch));
        if (result.dryRun) {
          throw new Error("The import failed.");
        }
        written = foldWrite(written, result);
      } catch (error) {
        return failedAt(error, { at, batch, batches, request, written });
      }
      done += batch.length;
      if (done < total && !signal.aborted) {
        progress();
      }
    }
    return { phase: "imported", written };
  } finally {
    signal.removeEventListener("abort", progress);
  }
};

/**
 * Runs `request` a batch at a time through `call`, one call at a time, reporting progress until it
 * settles. Stopping a check drops the answer it waits for; stopping an import lets the batch in
 * flight land, since a commit can't be recalled.
 */
export const runImport = (request: ImportRequest, io: ImportIo): Promise<SettledImportRun> =>
  request.mode === "check" ? runCheck(request, io) : runWrite(request, io);
