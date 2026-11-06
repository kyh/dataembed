"use client";

import { useMemo } from "react";

import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import type { CellStatus } from "@repo/contract/crm/value-schema";
import { referenceLabelOf } from "@repo/contract/record/record-schema";
import { FieldValue, TimeAgo } from "@repo/plugin-sdk/app";
import type { FieldValueContext } from "@repo/plugin-sdk/contributions/field-type-app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";

import { AI_ATTRIBUTE_TYPE } from "../config";
import { ProvenanceDetails } from "./provenance-popover";

const STATUS_LABELS: Record<CellStatus, string> = {
  done: "Done",
  failed: "Failed",
  idle: "Not run",
  queued: "Queued",
  running: "Running",
};

/**
 * Where each of the record's AI values came from: per AI field that has run here, its value, its
 * status and when it changed, the evidence and reasoning the model gave, and the sources it read
 * (or who set the value by hand).
 */
export const EvidencePanel = ({ context }: PanelProps<"record.aside" | "record.tabs">) => {
  const { attributes, object, record, recordId, referenceLabels } = context;
  const fieldContext = useMemo<FieldValueContext>(
    () => ({
      labelOf: (targetObjectId, id) => referenceLabelOf(referenceLabels, targetObjectId, id),
      object,
      // AI values name no records: no other object is needed to show them.
      objects: new Map([[object.id, object]]),
      rememberLabel: () => {
        // Read-only values: nothing is picked here.
      },
    }),
    [object, referenceLabels],
  );
  const filled = attributes.flatMap((attribute) => {
    const cell = record.cells[attribute.id];
    return attribute.type === AI_ATTRIBUTE_TYPE && isVisibleAttribute(attribute) && cell
      ? [{ attribute, cell }]
      : [];
  });
  if (filled.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No AI values yet: run a field to see where its answer came from.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-3">
      {filled.map(({ attribute, cell }) => (
        <li key={attribute.id} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h3 className="font-medium">{attribute.label}</h3>
            <span className="text-xs text-muted-foreground">
              {STATUS_LABELS[cell.status]} · <TimeAgo value={cell.updatedAt} />
            </span>
          </div>
          <div className="flex min-h-6 items-center">
            <FieldValue
              attribute={attribute}
              context={fieldContext}
              meta={cell}
              recordId={recordId}
              value={record.values[attribute.id]}
            />
          </div>
          {cell.status === "failed" && cell.error ? (
            <p className="text-destructive">{cell.error}</p>
          ) : null}
          {cell.provenance ? (
            <div className="flex flex-col gap-2">
              <ProvenanceDetails provenance={cell.provenance} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
};
