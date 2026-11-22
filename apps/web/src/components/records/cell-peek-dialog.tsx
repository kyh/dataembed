"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { isJsonObject } from "@repo/contract/crm/value-schema";
import { valueText } from "@repo/contract/crm/value-text";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { referenceIdOf, referenceLabelOf } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import type { CellPosition } from "@repo/datagrid/lib/data-grid-types";

/** A value whole: JSON laid out, an array one item to a line, anything else as its text. */
export const peekText = (attribute: Pick<Attribute, "type">, value: JsonValue | undefined) => {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  if (attribute.type === "json" || Array.isArray(value) || isJsonObject(value)) {
    return JSON.stringify(value, null, 2);
  }

  return valueText(value);
};

interface CellPeekDialogProps {
  attribute: Pick<Attribute, "label" | "type">;
  onClose: () => void;
  title: string;
  value: JsonValue | undefined;
}

const CellPeekDialog = ({ attribute, onClose, title, value }: CellPeekDialogProps) => {
  const text = peekText(attribute, value);

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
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
          <DialogTitle>{attribute.label}</DialogTitle>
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
  attributesById: ReadonlyMap<string, Attribute>;
  object: CrmObject;
  onClose: () => void;
  peek: CellPosition;
  referenceLabels: ReferenceLabels;
  rows: readonly RecordRow[];
}

/** Space on a focused cell: its value in full, read-only, a reference as its record's label. */
export const CellPeek = ({
  attributesById,
  object,
  onClose,
  peek,
  referenceLabels,
  rows,
}: CellPeekProps) => {
  const attribute = attributesById.get(peek.columnId);
  const row = rows.find((candidate) => candidate.id === peek.rowId);

  if (!attribute || !row) {
    return null;
  }

  const value = row.values[attribute.id];
  const target = attribute.config.reference?.targetObjectId;
  const id = target === undefined ? null : referenceIdOf(value);

  return (
    <CellPeekDialog
      attribute={attribute}
      onClose={onClose}
      title={recordTitle(object, [...attributesById.values()], row.values, (_, shown) =>
        valueText(shown),
      )}
      value={
        target === undefined || id === null ? value : referenceLabelOf(referenceLabels, target, id)
      }
    />
  );
};
