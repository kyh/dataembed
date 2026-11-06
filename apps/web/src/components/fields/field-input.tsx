"use client";

import { createElement } from "react";
import { LockIcon } from "lucide-react";

import type { FieldInputProps } from "@repo/plugin-sdk/app";
import { appRegistry } from "@/plugins/registry";

import { FieldValueView } from "./field-value";

const Empty = () => <span className="text-muted-foreground/60">Empty</span>;

/**
 * A field of a record page, as plugin UI shows it (`useHost().components.FieldInput`): when the
 * viewer may write it, its type's editor (text saves on blur, selects on change, a reference
 * through a record picker, an AI value through "Edit value"); otherwise its value, read-only, with
 * a lock beside plain text.
 */
export const FieldInput = (props: FieldInputProps) => {
  const { attribute, context, meta, onCommit, onRun, recordId, value } = props;
  const binding = appRegistry.fieldType(attribute.type)?.binding;
  if (attribute.writable.update && binding?.Editor) {
    return createElement(binding.Editor, {
      attribute,
      context,
      meta,
      onCommit,
      onRun,
      recordId,
      value: value ?? null,
    });
  }
  if (binding?.Cell) {
    return (
      <div className="flex min-h-8 items-center px-2 text-sm">
        <FieldValueView {...props} />
      </div>
    );
  }
  return (
    <div className="flex min-h-8 items-start gap-1.5 px-2 py-1.5 text-sm" title="Read-only">
      <span className="min-w-0 flex-1">
        <FieldValueView {...props} empty={<Empty />} />
      </span>
      <LockIcon
        className="mt-0.5 size-3 shrink-0 text-muted-foreground/60"
        aria-label="Read-only"
      />
    </div>
  );
};
