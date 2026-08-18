"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { VerdictCellValue } from "@repo/datagrid/lib/data-grid-types";
import { getCellKey } from "@repo/datagrid/lib/data-grid";

import type { WebsetSession } from "./webset-types";

/** URL/enrichment text cells, verdict chips, or null for not-yet-extracted values. */
type WebsetCellValue = string | VerdictCellValue | null;

type WebsetRow = Record<string, WebsetCellValue> & {
  id: string;
};

const enrichmentVariant = (format: string): "short-text" | "url" =>
  format === "url" ? "url" : "short-text";

type WebsetTableProps = {
  session: WebsetSession;
  height?: number;
};

export const WebsetTable = ({ session, height = 560 }: WebsetTableProps) => {
  const columns = React.useMemo<ColumnDef<DataGridFeatures, WebsetRow>[]>(() => {
    const enrichmentColumns = session.enrichments.map(
      (enrichment): ColumnDef<DataGridFeatures, WebsetRow> => ({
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
      (criterion): ColumnDef<DataGridFeatures, WebsetRow> => ({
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
        const enrichmentValuesById = new Map(
          result.enrichmentValues.map((value) => [value.enrichmentId, value.value]),
        );
        const evaluationsByCriterionId = new Map(
          result.evaluations.map((evaluation) => [evaluation.criterionId, evaluation]),
        );
        const row: WebsetRow = {
          id: result.id,
          url: result.url,
        };

        for (const enrichment of session.enrichments) {
          row[enrichment.id] = enrichmentValuesById.get(enrichment.id) ?? null;
        }

        for (const criterion of session.criteria) {
          const evaluation = evaluationsByCriterionId.get(criterion.id);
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

  // Cells of not-yet-verified results shimmer; keyed by result id so the
  // mapping survives sorting inside the grid.
  const pendingCells = React.useMemo(() => {
    const pending = new Set<string>();
    for (const result of session.results) {
      if (result.status !== "pending" && result.status !== "verifying") continue;
      for (const column of columns) {
        if (column.id && column.id !== "url") {
          pending.add(getCellKey(result.id, column.id));
        }
      }
    }
    return pending;
  }, [columns, session.results]);

  const grid = useDataGrid<WebsetRow>({
    data,
    columns,
    getRowId: (row) => row.id,
    readOnly: true,
    enableSearch: true,
    enablePaste: false,
    enableColumnSelection: false,
    pendingCells,
  });

  return <DataGrid {...grid} height={height} stretchColumns />;
};
