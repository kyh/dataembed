"use client";

import { createElement } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";

import { isCoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { FieldValueProps } from "@repo/plugin-sdk/app";
import { GenericOverlayValue } from "@/components/records/grid-cells";
import { ReferenceChip, referenceIdOf } from "@/components/records/reference-chip";
import { formatAttributeValueForViewer } from "@/lib/format-value";
import { appRegistry } from "@/plugins/registry";

/**
 * A field's value, read-only, as plugin UI shows it (`useHost().components.FieldValue`): the
 * type's own cell when it ships one (an AI value with its evidence), a referenced record as a
 * chip, otherwise the value's text (`compact` keeps it to one line).
 */
export const FieldValue = ({
  attribute,
  compact = false,
  context,
  meta,
  recordId,
  value,
}: FieldValueProps) => {
  const hydrated = useIsHydrated();
  const Cell = appRegistry.fieldType(attribute.type)?.binding.Cell;
  if (Cell) {
    return createElement(Cell, {
      attribute,
      context,
      editing: null,
      meta,
      onRun: null,
      recordId,
      value: value ?? null,
    });
  }
  if (!isCoreAttributeType(attribute.type)) {
    return <GenericOverlayValue meta={meta} value={value} />;
  }
  const targetId = attribute.config.reference?.targetObjectId;
  if (targetId !== undefined) {
    const id = referenceIdOf(value);
    return id === null ? null : (
      <ReferenceChip
        target={context.objects.get(targetId) ?? null}
        recordId={id}
        label={context.labelOf(targetId, id)}
      />
    );
  }
  const text = formatAttributeValueForViewer(attribute, value, hydrated);
  if (text === "") {
    return null;
  }
  return (
    <span className={compact ? "block truncate" : "break-words whitespace-pre-wrap"}>{text}</span>
  );
};
