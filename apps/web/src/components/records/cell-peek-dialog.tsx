"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { CrmRecord, ReferenceLabels } from "@repo/contract/record/record-schema";
import { referenceIdOf, referenceLabelOf } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isJsonObject } from "@repo/contract/value/value-schema";
import { valueText } from "@repo/contract/value/value-text";
import type { CellPosition } from "@repo/datagrid/lib/data-grid-types";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";

/** A value whole: JSON laid out, an array one item to a line, anything else as its text. */
export const peekText = (field: Pick<Field, "type">, value: JsonValue | undefined) => {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  if (field.type === "json" || Array.isArray(value) || isJsonObject(value)) {
    return JSON.stringify(value, null, 2);
  }

  return valueText(value);
};

interface CellPeekDialogProps {
  field: Pick<Field, "label" | "type">;
  onClose: () => void;
  title: string;
  value: JsonValue | undefined;
}

const CellPeekDialog = ({ field, onClose, title, value }: CellPeekDialogProps) => {
  const text = peekText(field, value);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent
        className="sm:max-w-2xl"
        onKeyDown={(event) => {
          if (event.key === " " && !event.repeat) {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{field.label}</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        {text === "" ? (
          <p className="text-sm text-muted-foreground">Empty</p>
        ) : (
          <pre className="max-h-[60vh] overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {text}
          </pre>
        )}
      </DialogContent>
    </Dialog>
  );
};

interface CellPeekProps {
  fieldsById: ReadonlyMap<string, Field>;
  object: CrmObject;
  onClose: () => void;
  peek: CellPosition;
  referenceLabels: ReferenceLabels;
  rows: readonly CrmRecord[];
}

/** Space on a focused cell: its value in full, read-only, a reference as its record's label. */
export const CellPeek = ({
  fieldsById,
  object,
  onClose,
  peek,
  referenceLabels,
  rows,
}: CellPeekProps) => {
  const field = fieldsById.get(peek.columnId);
  const row = rows.find((candidate) => candidate.id === peek.rowId);

  if (!field || !row) {
    return null;
  }

  const value = row.values[field.id];
  const target = field.config.reference?.targetObjectId;
  const id = target === undefined ? null : referenceIdOf(value);

  return (
    <CellPeekDialog
      field={field}
      onClose={onClose}
      title={recordTitle(object, [...fieldsById.values()], row.values, (_, shown) =>
        valueText(shown),
      )}
      value={
        target === undefined || id === null ? value : referenceLabelOf(referenceLabels, target, id)
      }
    />
  );
};
