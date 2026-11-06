"use client";

import { useMemo } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Icon } from "@repo/ui/components/icon";

import { referenceLabelOf } from "@repo/contract/record/record-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { FieldInput, Link, useHost } from "@repo/plugin-sdk/app";
import type { FieldValueContext } from "@repo/plugin-sdk/contributions/field-type-app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";

import { fieldsToShow } from "./fields";
import type { FieldsOptions } from "./manifest";

/**
 * The record's fields, one per row: its label, and its value as an editor where it may be
 * written (saved as the page saves, `context.save`), read-only otherwise. Its options choose the
 * fields and their order; by default every visible field shows.
 */
export const FieldsPanel = ({
  context,
  options,
}: PanelProps<"record.aside" | "record.tabs", FieldsOptions>) => {
  const { attributes, object, record, recordId, referenceLabels, runCell, save } = context;
  const host = useHost();
  const objects = useSuspenseQuery(host.orpc.objects.list.queryOptions({ input: {} })).data;
  const fieldContext = useMemo<FieldValueContext>(
    () => ({
      labelOf: (targetObjectId, id) => referenceLabelOf(referenceLabels, targetObjectId, id),
      object,
      objects: new Map(objects.objects.map((candidate) => [candidate.id, candidate])),
      rememberLabel: () => {
        // `save` remembers the label a reference editor picked, with the value it writes.
      },
    }),
    [object, objects, referenceLabels],
  );
  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-col gap-0.5">
        {fieldsToShow(attributes, options.attributes).map((attribute) => (
          <div key={attribute.id} className="grid grid-cols-[8.5rem_1fr] items-start gap-2">
            <dt
              className="flex h-8 items-center gap-1.5 truncate text-xs text-muted-foreground"
              title={attribute.description ?? attribute.label}
            >
              <Icon name={host.fields.type(attribute.type)?.icon} className="size-3.5 shrink-0" />
              <span className="truncate">{attribute.label}</span>
            </dt>
            <dd className="min-w-0">
              <FieldInput
                attribute={attribute}
                context={fieldContext}
                recordId={recordId}
                value={record.values[attribute.id]}
                meta={record.cells[attribute.id] ?? null}
                onRun={runCell(attribute)}
                onCommit={(value, label) => save(attribute, value, label)}
              />
            </dd>
          </div>
        ))}
      </dl>
      <p className="px-1 text-xs text-muted-foreground">
        <Link href={settingsHref(host.slug, `objects/${object.slug}`)} className="hover:underline">
          Manage fields
        </Link>
      </p>
    </div>
  );
};
