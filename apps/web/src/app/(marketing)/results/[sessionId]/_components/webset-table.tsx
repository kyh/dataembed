"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import { getCellKey } from "@repo/datagrid/lib/data-grid";
import { useDataGridStore } from "@repo/datagrid/stores/data-grid-store";

import type { WebsetSession } from "./webset-types";

type WebsetRow = Record<string, unknown> & {
  id: string;
  __incomplete: boolean;
};

const enrichmentVariant = (format: string): "short-text" | "url" =>
  format === "url" ? "url" : "short-text";

type WebsetTableProps = {
  session: WebsetSession;
  height?: number;
};

export const WebsetTable = ({ session, height = 560 }: WebsetTableProps) => {
  const setGeneratingCells = useDataGridStore((state) => state.setGeneratingCells);

  const columns = React.useMemo<ColumnDef<WebsetRow>[]>(() => {
    const enrichmentColumns = session.enrichments.map(
      (enrichment): ColumnDef<WebsetRow> => ({
        id: enrichment.id,
        accessorKey: enrichment.id,
        header: enrichment.label,
        size: 180,
        meta: {
          label: enrichment.label,
          cell: { variant: enrichmentVariant(enrichment.format) },
        },
      }),
    );

    const criteriaColumns = session.criteria.map(
      (criterion): ColumnDef<WebsetRow> => ({
        id: criterion.id,
        accessorKey: criterion.id,
        header: criterion.label,
        size: 140,
        meta: {
          label: criterion.label,
          cell: { variant: "verdict" },
        },
      }),
    );

    return [
      {
        id: "url",
        accessorKey: "url",
        header: "Source",
        size: 220,
        meta: { label: "Source", cell: { variant: "url" } },
      },
      ...enrichmentColumns,
      ...criteriaColumns,
      {
        id: "overall",
        accessorKey: "overall",
        header: "Overall",
        size: 110,
        meta: { label: "Overall", cell: { variant: "verdict" } },
      },
    ];
  }, [session.criteria, session.enrichments]);

  const data = React.useMemo<WebsetRow[]>(
    () =>
      session.results.map((result) => {
        const row: WebsetRow = {
          id: result.id,
          url: result.url,
          __incomplete: result.status === "pending" || result.status === "verifying",
        };

        for (const enrichment of session.enrichments) {
          row[enrichment.id] =
            result.enrichmentValues.find((value) => value.enrichmentId === enrichment.id)?.value ??
            null;
        }

        for (const criterion of session.criteria) {
          const evaluation = result.evaluations.find(
            (candidate) => candidate.criterionId === criterion.id,
          );
          row[criterion.id] = evaluation
            ? {
                verdict: evaluation.status,
                evidence: evaluation.evidence,
                description: criterion.description,
              }
            : null;
        }

        row.overall = { verdict: result.matchVerdict, evidence: null };
        return row;
      }),
    [session.criteria, session.enrichments, session.results],
  );

  React.useEffect(() => {
    const generating = new Set<string>();
    data.forEach((row, rowIndex) => {
      if (!row.__incomplete) return;
      for (const column of columns) {
        if (column.id && column.id !== "url") {
          generating.add(getCellKey(rowIndex, column.id));
        }
      }
    });
    setGeneratingCells(generating);
    return () => setGeneratingCells(new Set<string>());
  }, [columns, data, setGeneratingCells]);

  const { table, tableMeta, hasSelection, ...dataGridProps } = useDataGrid<WebsetRow>({
    data,
    columns,
    getRowId: (row) => row.id,
    readOnly: true,
    enableSearch: true,
    enablePaste: false,
    enableColumnSelection: false,
  });

  return (
    <DataGrid
      {...dataGridProps}
      table={table}
      tableMeta={tableMeta}
      hasSelection={hasSelection}
      height={height}
      stretchColumns
    />
  );
};
