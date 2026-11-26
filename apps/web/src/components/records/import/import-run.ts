import { ORPCError } from "@orpc/client";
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
import type { JsonObject } from "@repo/contract/value/value-schema";

export type ImportMode = "check" | "import";

/** `index`: the row's place among the file's rows, so a failure names its row, subsets too. */
export interface ImportRow {
  index: number;
  values: JsonObject;
}

/** A row's number in the file, whose header is row 1, as a parse error numbers it. */
export const rowOf = (index: number) => index + 2;

export interface RowSpan {
  from: number;
  to: number;
}

export const rowSpanText = ({ from, to }: RowSpan) =>
  from === to ? `Row ${from}` : `Rows ${from}–${to}`;

interface ImportOptions {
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

interface ImportWritten extends ImportCounts {
  /** What `activity.undo` takes to put back what the import updated. */
  activityIds: readonly string[];
}

export type ImportRun =
  | { phase: "idle" }
  | { done: number; phase: "checking"; total: number }
  | { done: number; phase: "importing"; stopping: boolean; total: number }
  | {
      failed: number;
      failures: readonly ImportFailure[];
      next: ImportRequest<"import"> | null;
      phase: "checked";
      would: ImportCounts;
    }
  | { message: string; phase: "checkFailed" }
  | { phase: "imported"; written: ImportWritten }
  | { phase: "importStopped"; rest: ImportRequest<"check">; written: ImportWritten }
  | {
      index: number | null;
      message: string;
      phase: "importFailed";
      rest: ImportRequest<"check">;
      written: ImportWritten;
    }
  | {
      phase: "importUnconfirmed";
      rest: ImportRequest<"check"> | null;
      rows: RowSpan;
      written: ImportWritten;
    };

export type SettledImportRun = Exclude<ImportRun, { phase: "checking" | "importing" }>;

/** An import that ended before its last batch landed. */
export type PartialImport = Extract<
  SettledImportRun,
  { phase: "importFailed" | "importStopped" | "importUnconfirmed" }
>;

export interface ImportIo {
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

const MAX_BATCH_BYTES = 1_000_000;

const NO_COUNTS: ImportCounts = { inserted: 0, skipped: 0, updated: 0 };

const batchesOf = (rows: readonly ImportRow[]) => {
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

const inputOf = (request: ImportRequest, batch: Batch) => ({
  dryRun: request.mode === "check",
  match: request.options.match,
  object: request.object,
  onConflict: request.options.onConflict,
  rows: batch.map((row) => row.values),
});

const addCounts = (sum: ImportCounts, counts: ImportCounts) => ({
  inserted: sum.inserted + counts.inserted,
  skipped: sum.skipped + counts.skipped,
  updated: sum.updated + counts.updated,
});

const fileIndexOf = (batch: Batch, index: number) => batch[index]?.index ?? null;

const foldCheck = (
  checked: Checked,
  batch: Batch,
  result: Extract<ImportResult, { dryRun: true }>,
) => ({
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

const foldWrite = (written: ImportWritten, result: Extract<ImportResult, { dryRun: false }>) => ({
  ...addCounts(written, result),
  activityIds: [...written.activityIds, ...result.activityIds],
});

const rowSpanOf = ([first, ...more]: Batch) => ({
  from: rowOf(first.index),
  to: rowOf((more.at(-1) ?? first).index),
});

const nextOf = (request: ImportRequest, checked: Checked) => {
  if (checked.failed > 0 && checked.failed !== checked.failures.length) {
    return null;
  }

  const failing = new Set(checked.failures.map((failure) => failure.index));
  const rows = request.rows.filter((row) => !failing.has(row.index));

  return (
    rows.length > 0 ? { ...request, mode: "import", rows } : null
  ) satisfies ImportRequest<"import"> | null;
};

const restOf = (request: ImportRequest, batches: readonly Batch[], from: number) =>
  ({
    ...request,
    mode: "check",
    rows: batches.slice(from).flat(),
  }) satisfies ImportRequest<"check">;

const failedAt = (cause: unknown, { at, batch, batches, request, written }: FailedBatch) => {
  if (failureOf(cause).kind === "unconfirmed") {
    const rest = restOf(request, batches, at + 1);

    return {
      phase: "importUnconfirmed",
      rest: rest.rows.length > 0 ? rest : null,
      rows: rowSpanOf(batch),
      written,
    } satisfies PartialImport;
  }

  const refused = cause instanceof ORPCError ? importRefusedData.safeParse(cause.data) : null;

  return {
    index: refused?.success === true ? fileIndexOf(batch, refused.data.index) : null,
    message: cause instanceof Error ? cause.message : "The import failed.",
    phase: "importFailed",
    rest: restOf(request, batches, at),
    written,
  } satisfies PartialImport;
};

/**
 * The file rows a partial import sent that may be in the table now: every one its `rest` doesn't
 * hold. Whatever runs next leaves them out, or a row without its key is added twice.
 */
export const rowsSentBy = (request: ImportRequest, run: PartialImport) => {
  const left = new Set(run.rest?.rows.map((row) => row.index));

  return request.rows.flatMap((row) => (left.has(row.index) ? [] : [row.index]));
};

const stoppedOf = async (signal: AbortSignal) =>
  // oxlint-disable-next-line promise/avoid-new -- an event has no promise to return, and Promise.withResolvers is newer than Next's browser targets (and not in its polyfills)
  await new Promise<null>((resolve) => {
    if (signal.aborted) {
      resolve(null);
    } else {
      signal.addEventListener(
        "abort",
        () => {
          resolve(null);
        },
        { once: true },
      );
    }
  });

const runCheck = async (request: ImportRequest, { call, onProgress, signal }: ImportIo) => {
  const total = request.rows.length;
  const stopped = stoppedOf(signal);
  let checked: Checked = { failed: 0, failures: [], would: NO_COUNTS };
  let done = 0;
  const batches = batchesOf(request.rows);
  onProgress({ done, phase: "checking", total });

  const checkFrom: (at: number) => Promise<SettledImportRun> = async (at) => {
    const batch = batches[at];

    if (batch === undefined) {
      return { ...checked, next: nextOf(request, checked), phase: "checked" };
    }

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

    return await checkFrom(at + 1);
  };

  return await checkFrom(0);
};

const runWrite = async (request: ImportRequest, { call, onProgress, signal }: ImportIo) => {
  const batches = batchesOf(request.rows);
  const total = request.rows.length;
  let written: ImportWritten = { ...NO_COUNTS, activityIds: [] };
  let done = 0;

  const progress = () => {
    onProgress({ done, phase: "importing", stopping: signal.aborted, total });
  };

  progress();
  signal.addEventListener("abort", progress);

  const writeFrom: (at: number) => Promise<SettledImportRun> = async (at) => {
    const batch = batches[at];

    if (batch === undefined) {
      return { phase: "imported", written };
    }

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

    return await writeFrom(at + 1);
  };

  try {
    return await writeFrom(0);
  } finally {
    signal.removeEventListener("abort", progress);
  }
};

/**
 * Runs `request` a batch at a time through `call`, one call at a time, reporting progress until it
 * settles. Stopping a check drops the answer it waits for; stopping an import lets the batch in
 * flight land, since a commit can't be recalled.
 */
export const runImport = async (request: ImportRequest, io: ImportIo) =>
  request.mode === "check" ? await runCheck(request, io) : await runWrite(request, io);
