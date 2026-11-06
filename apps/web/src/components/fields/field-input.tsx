"use client";

import type { FieldInputProps } from "@repo/plugin-sdk/app";
import { FieldValueEditor } from "@/components/record/field-value-editor";

/**
 * A field of a record page, editable in place when the viewer may write it, as plugin UI shows it
 * (`useHost().components.FieldInput`): the record page's own field editor, which renders a field
 * it can't write as locked text.
 */
export const FieldInput = ({
  attribute,
  context,
  meta,
  onCommit,
  onRun,
  recordId,
  value,
}: FieldInputProps) => (
  <FieldValueEditor
    attribute={attribute}
    context={context}
    meta={meta}
    onCommit={onCommit}
    onRun={onRun}
    recordId={recordId}
    value={value}
  />
);
