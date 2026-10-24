"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { VerdictCellValue } from "@repo/datagrid/lib/data-grid-types";
import { getCellKey } from "@repo/datagrid/lib/data-grid";

import type { WebsetCriterion, WebsetEnrichment, WebsetResult } from "./webset-types";

/** URL/enrichment text cells, verdict chips, or null for not-yet-extracted values. */
type WebsetCellValue = string | VerdictCellValue | null;

type WebsetRow = Record<string, WebsetCellValue> & {
  id: string;
};

const enrichmentVariant = (format: string): "short-text" | "url" =>
  format === "url" ? "url" : "short-text";

type ResultFields = Pick<WebsetResult, "id" | "matchVerdict" | "status" | "url">;

/**
 * The slice of a webset the table reads. A full `WebsetSession` satisfies it,
 * and so does the og:video scene's synthesized one.
 */
export interface WebsetTableSession {
  criteria: Pick<WebsetCriterion, "description" | "id" | "label">[];
  enrichments: Pick<WebsetEnrichment, "format" | "id" | "label">[];
  results: (ResultFields & {
    enrichmentValues: Pick<WebsetResult["enrichmentValues"][number], "enrichmentId" | "value">[];
    evaluations: Pick<WebsetResult["evaluations"][number], "criterionId" | "evidence" | "status">[];
  })[];
}

interface WebsetTableProps {
  session: WebsetTableSession;
  height?: number;
}

export const WebsetTable = ({ session, height = 560 }: WebsetTableProps) => {
  const columns = React.useMemo<ColumnDef<DataGridFeatures, WebsetRow>[]>(() => {
    const enrichmentColumns = session.enrichments.map(
      (enrichment): ColumnDef<DataGridFeatures, WebsetRow> => ({
        accessorKey: enrichment.id,
        header: enrichment.label,
        id: enrichment.id,
        meta: {
          cell: { variant: enrichmentVariant(enrichment.format) },
          label: enrichment.label,
        },
        size: 180,
      }),
    );

    const criteriaColumns = session.criteria.map(
      (criterion): ColumnDef<DataGridFeatures, WebsetRow> => ({
        accessorKey: criterion.id,
        header: criterion.label,
        id: criterion.id,
        meta: {
          cell: { variant: "verdict" },
          label: criterion.label,
        },
        size: 140,
      }),
    );

    return [
      {
        accessorKey: "url",
        header: "Source",
        id: "url",
        meta: { cell: { variant: "url" }, label: "Source" },
        size: 220,
      },
      ...enrichmentColumns,
      ...criteriaColumns,
      {
        accessorKey: "overall",
        header: "Overall",
        id: "overall",
        meta: { cell: { variant: "verdict" }, label: "Overall" },
        size: 110,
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
                description: criterion.description,
                evidence: evaluation.evidence,
                verdict: evaluation.status,
              }
            : null;
        }

        row.overall = { evidence: null, verdict: result.matchVerdict };
        return row;
      }),
    [session.criteria, session.enrichments, session.results],
  );

  // Cells of not-yet-verified results shimmer; keyed by result id so the
  // mapping survives sorting inside the grid.
  const pendingCells = React.useMemo(() => {
    const pending = new Set<string>();
    for (const result of session.results) {
      if (result.status !== "pending" && result.status !== "verifying") {
        continue;
      }
      for (const column of columns) {
        if (column.id && column.id !== "url") {
          pending.add(getCellKey(result.id, column.id));
        }
      }
    }
    return pending;
  }, [columns, session.results]);

  const grid = useDataGrid<WebsetRow>({
    columns,
    data,
    enableColumnSelection: false,
    enablePaste: false,
    enableSearch: true,
    getRowId: (row) => row.id,
    pendingCells,
    readOnly: true,
  });

  return <DataGrid {...grid} height={height} stretchColumns />;
};
