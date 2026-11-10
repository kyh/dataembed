"use client";

import { useState } from "react";
import { Button } from "@repo/ui/components/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@repo/ui/components/sheet";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { ResolvedSection } from "@repo/contract/layout/layout-schema";
import type { SlotId } from "@repo/contract/plugin/slots";
import type { SlotContexts } from "@repo/plugin-sdk/contributions/panels";
import { JsonSchemaForm } from "@/components/forms/json-schema-form";

import { useLayoutEditorContext } from "./layout-editor";
import { optionsEditorOf } from "./section-frame";

/** The options a form submitted, over the section's: a cleared field (null) goes back to its default. */
const mergedOptions = (current: JsonObject, changes: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.entries({ ...current, ...changes }).filter(([, value]) => value !== null),
  );

/**
 * A section's options, as the viewer sees them, in its `optionsEditorOf` (a schema's attribute
 * fields offer the record's attributes). Apply saves a `configure` op to the viewer's own layer;
 * the page shows it at once.
 */
export const ConfigureSectionSheet = <S extends Exclude<SlotId, "shell.aside">>({
  attributes,
  context,
  onClose,
  section,
}: {
  attributes: readonly Attribute[];
  context: SlotContexts[S];
  onClose: () => void;
  section: ResolvedSection;
}) => {
  const { dispatch, layout } = useLayoutEditorContext();
  const [options, setOptions] = useState<JsonObject>(section.options);
  const editor = optionsEditorOf(
    layout.contributions.find((contribution) => contribution.id === section.id),
  );
  const apply = (next: JsonObject) => {
    dispatch({ op: { id: section.id, op: "configure", options: next }, type: "op" });
    onClose();
  };
  const renderEditor = () => {
    if (editor === null) {
      return null;
    }
    switch (editor.kind) {
      case "custom": {
        const { Form } = editor;
        return (
          <>
            <div className="px-4">
              <Form context={context} options={options} onChange={setOptions} />
            </div>
            <SheetFooter className="flex-row justify-end">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => apply(options)}>Apply</Button>
            </SheetFooter>
          </>
        );
      }
      case "schema": {
        return (
          <div className="px-4 pb-4">
            <JsonSchemaForm
              attributes={attributes}
              blank="reset"
              schema={editor.schema}
              values={section.options}
              submitLabel="Apply"
              onCancel={onClose}
              onSubmit={(changes) => apply(mergedOptions(section.options, changes))}
            />
          </div>
        );
      }
      default: {
        return editor satisfies never;
      }
    }
  };
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Configure {section.title}</SheetTitle>
          <SheetDescription>
            What it shows on this page. The change is part of what you save.
          </SheetDescription>
        </SheetHeader>
        {renderEditor()}
      </SheetContent>
    </Sheet>
  );
};
