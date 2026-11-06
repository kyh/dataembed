"use client";

import { Icon } from "@repo/ui/components/icon";

import type { ClientFieldType } from "@/plugins/registry";

const TypeOption = ({ fieldType, onPick }: { fieldType: ClientFieldType; onPick: () => void }) => (
  <button
    type="button"
    onClick={onPick}
    className="flex items-start gap-3 rounded-md px-2 py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
  >
    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border bg-background">
      <Icon name={fieldType.declaration.icon} className="size-3.5 text-muted-foreground" />
    </span>
    <span className="min-w-0">
      <span className="block text-sm font-medium">{fieldType.declaration.label}</span>
      <span className="block text-xs text-muted-foreground">
        {fieldType.declaration.description}
      </span>
    </span>
  </button>
);

interface FieldTypePickerProps {
  /** The types a new field may take here, in bundled order. */
  fieldTypes: readonly ClientFieldType[];
  onPick: (type: string) => void;
}

/** The field types to start a new field from: the plugins' types, then the basic (core) ones. */
export const FieldTypePicker = ({ fieldTypes, onPick }: FieldTypePickerProps) => {
  const pluginTypes = fieldTypes.filter((fieldType) => !fieldType.core);
  const basicTypes = fieldTypes.filter((fieldType) => fieldType.core);
  return (
    <div className="flex flex-col gap-4">
      {pluginTypes.length > 0 ? (
        <section className="flex flex-col gap-0.5">
          <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">From plugins</h3>
          {pluginTypes.map((fieldType) => (
            <TypeOption
              key={fieldType.type}
              fieldType={fieldType}
              onPick={() => onPick(fieldType.type)}
            />
          ))}
        </section>
      ) : null}
      <section className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
        <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground sm:col-span-2">Basic</h3>
        {basicTypes.map((fieldType) => (
          <TypeOption
            key={fieldType.type}
            fieldType={fieldType}
            onPick={() => onPick(fieldType.type)}
          />
        ))}
      </section>
    </div>
  );
};
