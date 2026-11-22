"use client";

import { useState } from "react";
import { ChevronsDownUpIcon, ChevronsUpDownIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { documentsOptions } from "@repo/bundled-plugins/core/core-views";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, RecordRow } from "@repo/contract/crm/value-schema";
import { valueText } from "@repo/contract/crm/value-text";
import { recordTitle } from "@repo/contract/record/record-title";
import { countLabel } from "@repo/contract/text";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { ReadFallback } from "@/components/app/read-fallback";

import { useRecordList } from "./use-record-list";

type DocumentsViewProps = ViewTypeProps<typeof documentsOptions>;

/** A record as JSON keyed by its fields' slugs, empty ones included: what the card shows. */
export const recordDocument = (
  row: RecordRow,
  attributes: readonly Pick<Attribute, "id" | "slug">[],
) => {
  const document: JsonObject = {};

  for (const attribute of attributes) {
    document[attribute.slug] = row.values[attribute.id] ?? null;
  }

  return document;
};

const DocumentCard = ({
  attributes,
  open,
  row,
  title,
}: {
  attributes: readonly Attribute[];
  open: boolean;
  row: RecordRow;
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
        {JSON.stringify(recordDocument(row, attributes), null, 2)}
      </pre>
    </details>
  </li>
);

/** Each record as an expandable JSON document of its fields, filtered and sorted like the view. */
export const DocumentsView = ({
  attributes,
  Header,
  object,
  query,
  Toolbar,
}: DocumentsViewProps) => {
  const list = useRecordList({ ...query, object: object.id }, object);
  const [expanded, setExpanded] = useState(false);
  const shown = attributes.filter(isVisibleAttribute);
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
                attributes={shown}
                open={expanded}
                row={row}
                title={recordTitle(object, attributes, row.values, (_, value) => valueText(value))}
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
      <Header count={list.total ? countLabel(list.total) : null} />
      <Toolbar>
        <Button variant="outline" size="sm" onClick={() => setExpanded((previous) => !previous)}>
          {expanded ? <ChevronsDownUpIcon /> : <ChevronsUpDownIcon />}
          {expanded ? "Collapse all" : "Expand all"}
        </Button>
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {body()}
        {more?.kind === "available" ? (
          <div className="flex justify-center pt-3">
            <Button variant="outline" size="sm" onClick={() => more.load()}>
              Load more
            </Button>
          </div>
        ) : null}
        {more?.kind === "failed" ? <ReadFallback read={more.read} /> : null}
      </div>
    </>
  );
};
