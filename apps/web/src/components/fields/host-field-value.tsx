"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import type { FieldValueProps } from "@repo/plugin-sdk/app";
import { createElement, Fragment } from "react";
import type { ReactNode } from "react";

import { appRegistry } from "#/plugin-host/registry.ts";

import { formatFieldValue } from "./format-field-value.ts";

interface HostFieldValueProps extends FieldValueProps {
  /** Shown for a value with no text (none by default). */
  empty?: ReactNode;
}

/**
 * A field's value, read-only, by its type's binding: the type's own cell when it ships one (a
 * reference's chip); else the value's text (`compact` keeps it to one line), as the type formats
 * it.
 */
export const HostFieldValue = ({
  field,
  compact = false,
  context,
  empty = null,
  recordId,
  value,
}: HostFieldValueProps) => {
  const hydrated = useIsHydrated();
  const fieldType = appRegistry.fieldType(field.type);
  const Cell = fieldType?.binding.Cell;

  if (Cell) {
    return createElement(Cell, {
      field,
      context,
      editing: null,
      recordId,
      value: value ?? null,
    });
  }

  const text = formatFieldValue(field, value, { viewer: hydrated });

  if (text === "") {
    return createElement(Fragment, null, empty);
  }

  return (
    <span className={compact ? "block truncate" : "break-words whitespace-pre-wrap"}>{text}</span>
  );
};
