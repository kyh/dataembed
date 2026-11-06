"use client";

import { createElement, useRef } from "react";
import { CircleAlertIcon, ClockIcon, LoaderCircleIcon } from "lucide-react";
import { Popover, PopoverContent } from "@repo/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import type { CellContext } from "@tanstack/react-table";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CellMeta, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { valueText } from "@/lib/record-values";
import { appRegistry } from "@/plugins/registry";

import { RecordPicker } from "./record-picker";
import { ReferenceChip, referenceIdOf } from "./reference-chip";
import { referenceLabelOf, useRecordsGrid } from "./records-context";

type RecordCellContext = CellContext<DataGridFeatures, RecordRow>;

/**
 * A `record_reference` cell: the referenced record as a chip linking to its page. While editing
 * (Enter, or double-click) it opens a record picker; the choice is written like any cell edit.
 */
export const ReferenceCell = ({
  attribute,
  context,
}: {
  attribute: Attribute;
  context: RecordCellContext;
}) => {
  const { objectsById, referenceLabels, rememberLabel } = useRecordsGrid();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const targetId = attribute.config.reference?.targetObjectId ?? "";
  const target = objectsById.get(targetId) ?? null;
  const recordId = referenceIdOf(context.getValue<JsonValue | undefined>());
  const { cell } = context;
  const editing = cell.getIsEditing();

  return (
    <span ref={anchorRef} className="flex h-full min-w-0 items-center">
      {recordId === null ? null : (
        <ReferenceChip
          target={target}
          recordId={recordId}
          label={referenceLabelOf(referenceLabels, targetId, recordId)}
        />
      )}
      {editing && target ? (
        <Popover
          open
          onOpenChange={(open) => {
            if (!open) {
              cell.table.stopEditing();
            }
          }}
        >
          <PopoverContent
            data-grid-cell-editor=""
            anchor={anchorRef}
            align="start"
            className="w-auto p-0"
          >
            <RecordPicker
              targetObject={target.id}
              targetLabel={target.labelPlural}
              selectedId={recordId}
              onSelect={(id, label) => {
                rememberLabel(target.id, id, label);
                cell.setValue(id);
                cell.table.stopEditing();
              }}
              onClear={() => {
                cell.setValue(null);
                cell.table.stopEditing();
              }}
            />
          </PopoverContent>
        </Popover>
      ) : null}
    </span>
  );
};

const STATUS_VIEW = {
  failed: { icon: CircleAlertIcon, label: "Failed", tone: "text-destructive" },
  queued: { icon: ClockIcon, label: "Queued", tone: "text-muted-foreground" },
  running: { icon: LoaderCircleIcon, label: "Running…", tone: "text-muted-foreground" },
} as const;

/** The overlay value with its status, for plugin types that ship no cell of their own. */
export const GenericOverlayValue = ({
  meta,
  value,
}: {
  meta: CellMeta | null;
  value: JsonValue | undefined;
}) => {
  const status = meta?.status ?? "idle";
  if (status === "queued" || status === "running" || status === "failed") {
    const view = STATUS_VIEW[status];
    const content = (
      <span className={`flex min-w-0 items-center gap-1.5 ${view.tone}`}>
        <view.icon className={`size-3.5 shrink-0 ${status === "running" ? "animate-spin" : ""}`} />
        <span className="truncate">{view.label}</span>
      </span>
    );
    return status === "failed" && meta?.error ? (
      <Tooltip>
        <TooltipTrigger render={content} />
        <TooltipContent>{meta.error}</TooltipContent>
      </Tooltip>
    ) : (
      content
    );
  }
  const text = valueText(value);
  return text === "" ? null : <span className="truncate">{text}</span>;
};

/**
 * A plugin attribute's cell: the plugin's own `Cell` when its app entry ships one (e.g. the AI
 * cell with run/retry and evidence), otherwise the generic overlay renderer.
 */
export const PluginCell = ({
  attribute,
  context,
}: {
  attribute: Attribute;
  context: RecordCellContext;
}) => {
  const { object, objectsById, referenceLabels, rememberLabel, runCell } = useRecordsGrid();
  const row = context.row.original;
  const value = context.getValue<JsonValue | undefined>();
  const meta = row.cells[attribute.id] ?? null;
  const Cell = appRegistry.fieldType(attribute.type)?.binding.Cell;

  if (!Cell) {
    return (
      <span className="flex h-full min-w-0 items-center">
        <GenericOverlayValue meta={meta} value={value} />
      </span>
    );
  }
  return createElement(Cell, {
    attribute,
    context: {
      labelOf: (targetObjectId, recordId) =>
        referenceLabelOf(referenceLabels, targetObjectId, recordId),
      object,
      objects: objectsById,
      rememberLabel,
    },
    editing: null,
    meta,
    onRun: runCell(attribute, row.id),
    recordId: row.id,
    value: value ?? null,
  });
};
