"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { ResolvedSection } from "@repo/contract/layout/layout-schema";
import type { AdditivePlaceId } from "@repo/contract/plugin/places";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { PlaceContexts } from "@repo/plugin-sdk/contributions/panels";
import { Button } from "@repo/ui/components/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@repo/ui/components/sheet";
import { useState } from "react";

import { JsonSchemaForm } from "#/components/forms/json-schema-form.tsx";

import { optionsEditorOf } from "./editable-section.tsx";
import { useLayoutEditorContext } from "./layout-editor.tsx";

const mergedOptions = (current: JsonObject, changes: JsonObject) =>
  Object.fromEntries(
    Object.entries({ ...current, ...changes }).filter(([, value]) => value !== null),
  );

/**
 * A section's options, as the viewer sees them, in its `optionsEditorOf` (an option naming a
 * field offers the record's fields). Apply saves a `configure` op to the viewer's own layer;
 * the page shows it at once.
 */
export const ConfigureSectionSheet = ({
  fields,
  context,
  onClose,
  section,
}: {
  fields: readonly Field[];
  context: PlaceContexts[AdditivePlaceId];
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
              <Button
                onClick={() => {
                  apply(options);
                }}
              >
                Apply
              </Button>
            </SheetFooter>
          </>
        );
      }

      case "schema": {
        return (
          <div className="px-4 pb-4">
            <JsonSchemaForm
              fields={fields}
              schema={editor.schema}
              values={section.options}
              submitLabel="Apply"
              onCancel={onClose}
              onSubmit={(changes) => {
                apply(mergedOptions(section.options, changes));
              }}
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
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Configure {section.title}</SheetTitle>
          <SheetDescription>What it shows on this page. Changes save to Just me.</SheetDescription>
        </SheetHeader>
        {renderEditor()}
      </SheetContent>
    </Sheet>
  );
};
