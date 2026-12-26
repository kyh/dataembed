"use client";

import { objectSettingsHref } from "@repo/contract/workspace/workspace-paths";
import {
  FieldInput,
  Link,
  useFieldValueContext,
  useHost,
  useIsVisitor,
} from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";
import { Icon } from "@repo/ui/components/icon";

import { fieldsToShow } from "./fields.ts";
import type { FieldsOptions } from "./manifest.ts";

export const FieldsPanel = ({
  context,
  options,
}: PanelProps<"record.side" | "record.tabs", FieldsOptions>) => {
  const { fields, object, record, recordId, referenceLabels, save } = context;
  const host = useHost();
  const visitor = useIsVisitor();
  const fieldContext = useFieldValueContext(referenceLabels);

  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-col gap-0.5">
        {fieldsToShow(fields, options.fields).map((field) => (
          <div key={field.id} className="grid grid-cols-[8.5rem_1fr] items-start gap-2.5">
            <dt
              className="flex h-8 items-center gap-1.5 truncate text-xs text-muted-foreground"
              title={field.description ?? field.label}
            >
              <Icon name={host.fields.type(field.type)?.icon} className="size-3.5 shrink-0" />
              <span className="truncate">{field.label}</span>
            </dt>
            <dd className="min-w-0">
              <FieldInput
                field={field}
                context={fieldContext}
                recordId={recordId}
                value={record.values[field.id]}
                onCommit={async (value) => await save(field, value)}
              />
            </dd>
          </div>
        ))}
      </dl>
      {visitor ? null : (
        <p className="text-xs text-muted-foreground">
          <Link href={objectSettingsHref(host.slug, object.slug)} className="hover:underline">
            Manage fields
          </Link>
        </p>
      )}
    </div>
  );
};
