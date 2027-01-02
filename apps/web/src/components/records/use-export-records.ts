"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { formatCount } from "@repo/contract/text";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { toast } from "@repo/ui/lib/toast";
import { useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useAbortableRun } from "#/hooks/use-abortable-run.ts";
import type { ExportFormat } from "#/lib/export-rows.ts";
import { downloadTable, MAX_EXPORT_ROWS } from "#/lib/export-rows.ts";
import { showError } from "#/lib/show-error.ts";
import { orpc } from "#/orpc/client.ts";

import type { ObjectViewQuery } from "./use-record-list.ts";

const EXPORT_PAGE_SIZE = 200;

interface ReadOptions {
  fields: readonly Field[];
  onPage: (loaded: number) => void;
  query: ObjectViewQuery;
  signal: AbortSignal;
  workspace: string;
}

const readRows = async ({ fields, onPage, query, signal, workspace }: ReadOptions) => {
  const rows: JsonValue[][] = [];

  const readFrom: (cursor: string | undefined) => Promise<string | undefined> = async (cursor) => {
    const page = await orpc.records.list.call(
      {
        fields: fields.map((field) => field.id),
        cursor,
        filter: query.filter,
        limit: Math.min(EXPORT_PAGE_SIZE, MAX_EXPORT_ROWS - rows.length),
        object: query.object,
        search: query.search,
        sorts: [...query.sorts],
        timeZone: query.timeZone,
        workspace,
      },
      { signal },
    );

    for (const row of page.records) {
      rows.push(fields.map((field) => row.values[field.id] ?? null));
    }

    const next = page.nextCursor ?? undefined;
    onPage(rows.length);

    return next !== undefined && rows.length < MAX_EXPORT_ROWS ? await readFrom(next) : next;
  };

  const last = await readFrom(undefined);

  return { more: last !== undefined, rows };
};

const readOrShow = async (options: ReadOptions) => {
  try {
    return await readRows(options);
  } catch (error) {
    if (!options.signal.aborted) {
      showError(error instanceof Error ? error : "The export failed.");
    }

    return null;
  }
};

/** Leaving the page or `cancel` stops it. `progress` is the rows read so far, while one runs. */
export const useExportRecords = (query: ObjectViewQuery, name: string) => {
  const workspace = useWorkspaceSlug();
  const [progress, setProgress] = useState<number | null>(null);
  const runs = useAbortableRun();

  const cancel = () => {
    runs.stop();
  };

  const start = async (format: ExportFormat, fields: readonly Field[]) => {
    const read = await runs.start(async (signal) => {
      setProgress(0);
      const rows = await readOrShow({ fields, onPage: setProgress, query, signal, workspace });
      setProgress(null);

      return rows;
    });

    if (read === null) {
      return;
    }

    downloadTable({ columns: fields.map((field) => field.label), rows: read.rows }, format, name);

    if (read.more) {
      toast.warning(`Exported the first ${formatCount(MAX_EXPORT_ROWS)} rows`, {
        description: "Filter the view to export the rest.",
      });
    }
  };

  return { cancel, progress, start };
};
