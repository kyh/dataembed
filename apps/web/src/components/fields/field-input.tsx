"use client";

import type { FieldInputProps } from "@repo/plugin-sdk/app";
import { useIsVisitor } from "@repo/plugin-sdk/app";
import { LockIcon } from "lucide-react";
import { createElement } from "react";

import { appRegistry } from "#/plugin-host/registry.ts";

import { HostFieldValue } from "./host-field-value.tsx";

const Empty = () => <span className="text-muted-foreground/60">Empty</span>;

/**
 * A field of a record page, as plugin UI shows it (`useHost().components.FieldInput`): when the
 * viewer may write it, its type's editor (text saves on blur, selects on change, a reference
 * through a record picker); otherwise its value, read-only, with a lock beside plain text but in the
 * public demo, where every field would have one.
 */
export const FieldInput = (props: FieldInputProps) => {
  const { field, context, onCommit, recordId, value } = props;
  const visitor = useIsVisitor();
  const binding = appRegistry.fieldType(field.type)?.binding;

  if (field.writable.update && binding?.Editor) {
    return createElement(binding.Editor, {
      field,
      context,
      onCommit,
      recordId,
      value: value ?? null,
    });
  }

  if (binding?.Cell) {
    return (
      <div className="flex min-h-8 items-center px-2 text-sm">
        <HostFieldValue {...props} />
      </div>
    );
  }

  return (
    <div className="flex min-h-8 items-start gap-1.5 px-2 py-1.5 text-sm" title="Read-only">
      <span className="min-w-0 flex-1">
        <HostFieldValue {...props} empty={<Empty />} />
      </span>
      {visitor ? null : (
        <LockIcon
          className="mt-0.5 size-3 shrink-0 text-muted-foreground/60"
          aria-label="Read-only"
        />
      )}
    </div>
  );
};
