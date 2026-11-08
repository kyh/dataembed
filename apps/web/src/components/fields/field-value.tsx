"use client";

import { createElement } from "react";
import type { ReactNode } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";

import type { FieldValueProps } from "@repo/plugin-sdk/app";
import { appRegistry } from "@/plugins/registry";

import { formatFieldValue } from "./format-field-value";

interface FieldValueViewProps extends FieldValueProps {
  /** Shown for a value with no text (none by default). */
  empty?: ReactNode;
}

/**
 * A field's value, read-only, by its type's binding: the type's own cell when it ships one (a
 * reference's chip); else the value's text (`compact` keeps it to one line), as the type formats
 * it.
 */
export const FieldValueView = ({
  attribute,
  compact = false,
  context,
  empty = null,
  recordId,
  value,
}: FieldValueViewProps) => {
  const hydrated = useIsHydrated();
  const fieldType = appRegistry.fieldType(attribute.type);
  const Cell = fieldType?.binding.Cell;
  if (Cell) {
    return createElement(Cell, {
      attribute,
      context,
      editing: null,
      recordId,
      value: value ?? null,
    });
  }
  const text = formatFieldValue(attribute, value, { viewer: hydrated });
  if (text === "") {
    return empty;
  }
  return (
    <span className={compact ? "block truncate" : "break-words whitespace-pre-wrap"}>{text}</span>
  );
};

/** A field's value as plugin UI shows it (`useHost().components.FieldValue`). */
export const FieldValue = FieldValueView;
