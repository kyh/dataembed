"use client";

import type { CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import { CORE_TYPE_META } from "@repo/contract/crm/attribute-schema";
import type { PluginFieldTypeInfo } from "@repo/contract/plugin/plugin-schema";
import { AppIcon } from "@/components/app/app-icon";
import { CREATABLE_CORE_TYPES } from "@/lib/attribute-types";

interface TypeOptionProps {
  description: string;
  icon: string;
  label: string;
  onPick: () => void;
}

const TypeOption = ({ description, icon, label, onPick }: TypeOptionProps) => (
  <button
    type="button"
    onClick={onPick}
    className="flex items-start gap-3 rounded-md px-2 py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
  >
    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border bg-background">
      <AppIcon name={icon} className="size-3.5 text-muted-foreground" />
    </span>
    <span className="min-w-0">
      <span className="block text-sm font-medium">{label}</span>
      <span className="block text-xs text-muted-foreground">{description}</span>
    </span>
  </button>
);

interface FieldTypePickerProps {
  /** References are only offered on objects whose table we manage. */
  allowReferences: boolean;
  onPick: (type: string) => void;
  pluginTypes: PluginFieldTypeInfo[];
}

/** The list of field types to start a new field from: core types, then plugin types. */
export const FieldTypePicker = ({ allowReferences, onPick, pluginTypes }: FieldTypePickerProps) => {
  const coreTypes = CREATABLE_CORE_TYPES.filter(
    (type: CoreAttributeType) => allowReferences || type !== "record_reference",
  );
  return (
    <div className="flex flex-col gap-4">
      {pluginTypes.length > 0 ? (
        <section className="flex flex-col gap-0.5">
          <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">From plugins</h3>
          {pluginTypes.map((fieldType) => (
            <TypeOption
              key={fieldType.type}
              icon={fieldType.icon}
              label={fieldType.label}
              description={fieldType.description}
              onPick={() => onPick(fieldType.type)}
            />
          ))}
        </section>
      ) : null}
      <section className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
        <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground sm:col-span-2">Basic</h3>
        {coreTypes.map((type) => (
          <TypeOption
            key={type}
            icon={CORE_TYPE_META[type].icon}
            label={CORE_TYPE_META[type].label}
            description={CORE_TYPE_META[type].description}
            onPick={() => onPick(type)}
          />
        ))}
      </section>
    </div>
  );
};
