"use client";

import type { documentsOptions } from "@repo/bundled-plugins/core-views";
import type { Field } from "@repo/contract/field/field-schema";
import { isVisibleField } from "@repo/contract/field/field-schema";
import type { CrmRecord } from "@repo/contract/record/record-schema";
import { countLabel } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { valueText } from "@repo/contract/value/value-text";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { ChevronsDownUpIcon, ChevronsUpDownIcon } from "lucide-react";
import { useState } from "react";

import { ReadFallback } from "@/components/app/read-fallback";

import { useRecordList } from "./use-record-list";

type DocumentsViewProps = ViewTypeProps<typeof documentsOptions>;

/** A record as JSON keyed by its fields' slugs, empty ones included: what the card shows. */
export const recordDocument = (row: CrmRecord, fields: readonly Pick<Field, "id" | "slug">[]) => {
  const document: JsonObject = {};

  for (const field of fields) {
    document[field.slug] = row.values[field.id] ?? null;
  }

  return document;
};

const DocumentCard = ({
  fields,
  open,
  row,
  title,
}: {
  fields: readonly Field[];
  open: boolean;
  row: CrmRecord;
  title: string;
}) => (
  <li>
    <details open={open} className="group rounded-lg border bg-card">
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-medium outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50">
        <span className="truncate">{title}</span>
        <span className="ms-auto shrink-0 font-mono text-xs text-muted-foreground group-open:hidden">
          {Object.keys(row.values).length} fields
        </span>
      </summary>
      <pre className="overflow-x-auto border-t px-3 py-2 font-mono text-xs leading-relaxed">
        {JSON.stringify(recordDocument(row, fields), null, 2)}
      </pre>
    </details>
  </li>
);

/** Each record as an expandable JSON document of its fields, filtered and sorted like the view. */
export const DocumentsView = ({ fields, Header, object, query }: DocumentsViewProps) => {
  const list = useRecordList({ ...query, object: object.id }, object);
  const [expanded, setExpanded] = useState(false);
  const shown = fields.filter(isVisibleField);
  const { status } = list;

  const body = () => {
    switch (status.kind) {
      case "loading": {
        return <Skeleton className="h-40 w-full" />;
      }

      case "failed": {
        return <ReadFallback read={status.read} />;
      }

      case "ready":
      case "replacing": {
        return list.rows.length === 0 ? (
          <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            No {object.labelPlural.toLowerCase()} match this view.
          </p>
        ) : (
          <ul className="grid gap-2" aria-label={`${object.labelPlural} as documents`}>
            {list.rows.map((row, index) => (
              <DocumentCard
                key={`${row.id ?? index}:${String(expanded)}`}
                fields={shown}
                open={expanded}
                row={row}
                title={recordTitle(object, fields, row.values, (_, value) => valueText(value))}
              />
            ))}
          </ul>
        );
      }

      default: {
        return status satisfies never;
      }
    }
  };

  const more = status.kind === "ready" ? status.more : null;

  return (
    <>
      <Header count={list.total ? countLabel(list.total) : null}>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setExpanded((previous) => !previous);
          }}
        >
          {expanded ? <ChevronsDownUpIcon /> : <ChevronsUpDownIcon />}
          {expanded ? "Collapse all" : "Expand all"}
        </Button>
      </Header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {body()}
        {more?.kind === "available" ? (
          <div className="flex justify-center pt-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                more.load();
              }}
            >
              Load more
            </Button>
          </div>
        ) : null}
        {more?.kind === "failed" ? <ReadFallback read={more.read} /> : null}
      </div>
    </>
  );
};
