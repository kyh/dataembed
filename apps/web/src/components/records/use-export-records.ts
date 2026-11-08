"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { formatCount } from "@repo/contract/text";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import type { ExportFormat } from "@/lib/export-rows";
import { downloadTable, MAX_EXPORT_ROWS } from "@/lib/export-rows";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";

/** The largest page `records.list` answers. */
const EXPORT_PAGE_SIZE = 200;

/** The records a view shows: its object, filter, search and sorts. */
export interface ExportQuery {
  filter: FilterGroup;
  /** Object id. */
  object: string;
  search: string;
  sorts: readonly SortItem[];
  timeZone: string;
}

/** An export under way: its format and the rows read so far. */
export interface ExportProgress {
  format: ExportFormat;
  loaded: number;
}

interface ReadOptions {
  attributes: readonly Attribute[];
  onPage: (loaded: number) => void;
  query: ExportQuery;
  signal: AbortSignal;
  workspace: string;
}

/**
 * The query's records, page after page, until the last or `MAX_EXPORT_ROWS`; `more` when rows
 * were left. Through the client rather than the query cache, which would keep every page.
 */
const readRows = async ({ attributes, onPage, query, signal, workspace }: ReadOptions) => {
  const rows: JsonValue[][] = [];
  let cursor: string | undefined;
  do {
    const page = await orpc.records.list.call(
      {
        attributeIds: attributes.map((attribute) => attribute.id),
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
    for (const row of page.rows) {
      rows.push(attributes.map((attribute) => row.values[attribute.id] ?? null));
    }
    cursor = page.nextCursor ?? undefined;
    onPage(rows.length);
  } while (cursor !== undefined && rows.length < MAX_EXPORT_ROWS);
  return { more: cursor !== undefined, rows };
};

/**
 * Exports the records a view shows, the columns given, to a file named after `name`. Leaving the
 * page or `cancel` stops it.
 */
export const useExportRecords = (query: ExportQuery, name: string) => {
  const workspace = useWorkspaceSlug();
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const cancel = () => running.current?.abort();

  const start = async (format: ExportFormat, attributes: readonly Attribute[]) => {
    if (running.current) {
      return;
    }
    const controller = new AbortController();
    running.current = controller;
    setProgress({ format, loaded: 0 });
    let read: Awaited<ReturnType<typeof readRows>>;
    try {
      read = await readRows({
        attributes,
        onPage: (loaded) => setProgress({ format, loaded }),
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
    downloadTable(
      { columns: attributes.map((attribute) => attribute.label), rows: read.rows },
      format,
      name,
    );
    if (read.more) {
      toast.warning(`Exported the first ${formatCount(MAX_EXPORT_ROWS)} rows`, {
        description: "Filter the view to export the rest.",
      });
    }
  };

  return { cancel, progress, start };
};
