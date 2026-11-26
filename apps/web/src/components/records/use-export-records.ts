"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { formatCount } from "@repo/contract/text";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { toast } from "@repo/ui/components/sonner";
import { useEffect, useRef, useState } from "react";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import type { ExportFormat } from "@/lib/export-rows";
import { downloadTable, MAX_EXPORT_ROWS } from "@/lib/export-rows";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";

import type { ObjectViewQuery } from "./use-record-list";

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

/** Leaving the page or `cancel` stops it. `progress` is the rows read so far, while one runs. */
export const useExportRecords = (query: ObjectViewQuery, name: string) => {
  const workspace = useWorkspaceSlug();
  const [progress, setProgress] = useState<number | null>(null);
  const running = useRef<AbortController | null>(null);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the export under way (its AbortController): leaving the page stops its reads, which only a cleanup sees
  useEffect(() => () => running.current?.abort(), []);

  const cancel = () => running.current?.abort();

  const start = async (format: ExportFormat, fields: readonly Field[]) => {
    if (running.current) {
      return;
    }

    const controller = new AbortController();
    running.current = controller;
    setProgress(0);
    let read: Awaited<ReturnType<typeof readRows>>;

    try {
      read = await readRows({
        fields,
        onPage: setProgress,
        query,
        signal: controller.signal,
        workspace,
      });
    } catch (error) {
      running.current = null;
      setProgress(null);

      if (!controller.signal.aborted) {
        showError(error instanceof Error ? error : "The export failed.");
      }

      return;
    }

    running.current = null;
    setProgress(null);
    downloadTable({ columns: fields.map((field) => field.label), rows: read.rows }, format, name);

    if (read.more) {
      toast.warning(`Exported the first ${formatCount(MAX_EXPORT_ROWS)} rows`, {
        description: "Filter the view to export the rest.",
      });
    }
  };

  return { cancel, progress, start };
};
