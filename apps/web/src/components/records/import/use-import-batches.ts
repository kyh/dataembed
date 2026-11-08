"use client";

import { useRef, useState } from "react";
import { ORPCError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { ImportConflictPolicy } from "@repo/contract/record/import-schema";
import { importRefusedData, MAX_IMPORT_ROWS } from "@repo/contract/record/import-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/** A batch's rows as JSON stay under this, well within what a request may carry. */
export const MAX_BATCH_BYTES = 1_000_000;

/** A run of the file's rows in one call: where it starts in the file, and its rows. */
export interface ImportBatch {
  offset: number;
  rows: readonly JsonObject[];
}

const encoder = new TextEncoder();

/** The rows in batches of at most `MAX_IMPORT_ROWS` rows and `maxBytes` of JSON, in order. */
export const batchesOf = (
  rows: readonly JsonObject[],
  maxBytes: number = MAX_BATCH_BYTES,
): ImportBatch[] => {
  const batches: ImportBatch[] = [];
  let current: JsonObject[] = [];
  let bytes = 0;
  let offset = 0;
  for (const [index, row] of rows.entries()) {
    const size = encoder.encode(JSON.stringify(row)).length + 1;
    if (current.length > 0 && (current.length === MAX_IMPORT_ROWS || bytes + size > maxBytes)) {
      batches.push({ offset, rows: current });
      current = [];
      bytes = 0;
      offset = index;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length > 0) {
    batches.push({ offset, rows: current });
  }
  return batches;
};

export interface ImportOptions {
  /** The attributes a row finds its record by; the object's key when left out. */
  match?: string[];
  onConflict: ImportConflictPolicy;
}

export interface ImportTotals {
  failed: number;
  inserted: number;
  skipped: number;
  updated: number;
}

/** A row that fails, by its index among the file's rows. */
export interface ImportRowFailure {
  attributeId: string | null;
  index: number;
  message: string;
}

const NO_TOTALS: ImportTotals = { failed: 0, inserted: 0, skipped: 0, updated: 0 };

export type ImportRun =
  | { phase: "idle" }
  | { done: number; dryRun: boolean; phase: "running"; total: number }
  /** A dry run's answer; `listedAll` when every failing row is in `failures`. */
  | { failures: ImportRowFailure[]; listedAll: boolean; phase: "checked"; totals: ImportTotals }
  /**
   * Written, all of it or (`stopped`) the batches before Cancel; `activityIds` are the entries of
   * the records it updated, what `activity.undo` takes.
   */
  | { activityIds: string[]; phase: "imported"; stopped: boolean; totals: ImportTotals }
  /**
   * A batch was refused: those before it are written (`totals`), it and those after it aren't.
   * `index` is the file's row it refused, when it named one.
   */
  | { index: number | null; message: string; phase: "failed"; totals: ImportTotals };

/**
 * Runs an import batch by batch (`batchesOf`), one `records.import` call at a time: `check` as a
 * dry run of every batch, `run` for real. Each batch is all or none; Cancel stops before the next
 * one. A batch refused mid-run leaves the ones before it written: check first.
 */
export const useImportBatches = () => {
  const workspace = useWorkspaceSlug();
  const write = useMutation(orpc.records.import.mutationOptions({ meta: { errorToast: false } }));
  const check = useMutation(
    orpc.records.import.mutationOptions({ meta: { errorToast: false, writesNothing: true } }),
  );
  const [run, setRun] = useState<ImportRun>({ phase: "idle" });
  const cancelled = useRef(false);

  const start = async (
    object: string,
    rows: readonly JsonObject[],
    options: ImportOptions,
    dryRun: boolean,
  ): Promise<ImportRun> => {
    cancelled.current = false;
    const totals = { ...NO_TOTALS };
    const failures: ImportRowFailure[] = [];
    const activityIds: string[] = [];
    let unlisted = 0;
    let done = 0;
    const finish = (next: ImportRun) => {
      setRun(next);
      return next;
    };
    setRun({ done, dryRun, phase: "running", total: rows.length });
    for (const batch of batchesOf(rows)) {
      if (cancelled.current) {
        return finish({ activityIds, phase: "imported", stopped: true, totals });
      }
      try {
        const result = await (dryRun ? check : write).mutateAsync({
          dryRun,
          match: options.match,
          object,
          onConflict: options.onConflict,
          rows: [...batch.rows],
          workspace,
        });
        totals.failed += result.failed;
        totals.inserted += result.inserted;
        totals.skipped += result.skipped;
        totals.updated += result.updated;
        activityIds.push(...result.activityIds);
        unlisted += result.failed - result.failures.length;
        failures.push(
          ...result.failures.map((failure) => ({
            ...failure,
            index: batch.offset + failure.index,
          })),
        );
      } catch (error) {
        const refused = error instanceof ORPCError ? importRefusedData.safeParse(error.data) : null;
        return finish({
          index: refused?.success ? batch.offset + refused.data.index : null,
          message: error instanceof Error ? error.message : "The import failed.",
          phase: "failed",
          totals,
        });
      }
      done += batch.rows.length;
      setRun({ done, dryRun, phase: "running", total: rows.length });
    }
    return finish(
      dryRun
        ? { failures, listedAll: unlisted === 0, phase: "checked", totals }
        : { activityIds, phase: "imported", stopped: false, totals },
    );
  };

  return {
    cancel: () => {
      cancelled.current = true;
    },
    check: (object: string, rows: readonly JsonObject[], options: ImportOptions) =>
      start(object, rows, options, true),
    importRows: (object: string, rows: readonly JsonObject[], options: ImportOptions) =>
      start(object, rows, options, false),
    reset: () => setRun({ phase: "idle" }),
    run,
  };
};
