"use client";

import type { ReactNode } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { z } from "zod";

import { findRef } from "@repo/contract/crm/attribute-ref";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isText, jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { DataRef, UiNode, UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { valueAt } from "@repo/contract/plugin/ui-spec";
import {
  aggregateRecordsInput,
  aggregateResultSchema,
} from "@repo/contract/record/aggregate-schema";
import { recordHref } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import { Link, RecordLink, useHost } from "@repo/plugin-sdk/app";
import { Badge } from "@repo/ui/components/badge";
import { Skeleton } from "@repo/ui/components/skeleton";
import { AggregateResultChart } from "@/components/charts/aggregate-chart";
import { statValue } from "@/components/charts/aggregate-stat";
import { StatCard } from "@/components/charts/stat-card";
import type { Aggregate } from "@/components/charts/use-aggregate";
import { orpc } from "@/orpc/client";

import { SpecButton } from "./spec-button";
import type { BindingState } from "./use-spec-data";
import { useSpecScope } from "./use-spec-data";

const isNumber = (value: JsonValue | DataRef | undefined): value is number =>
  typeof value === "number";

const isBoolean = (value: JsonValue | undefined): value is boolean => typeof value === "boolean";

/** What a node shows for a literal or a `$data` ref: nothing yet while its binding reads. */
type Shown = { status: "pending" } | { status: "shown"; value: JsonValue | undefined };

const useShown = (value: string | number | DataRef): Shown => {
  const { bindings } = useSpecScope();
  if (isText(value) || isNumber(value)) {
    return { status: "shown", value };
  }
  const binding = bindings.get(value.$data);
  if (binding?.status === "pending") {
    return { status: "pending" };
  }
  return {
    status: "shown",
    value: binding?.status === "success" ? valueAt(binding.data, value.path) : undefined,
  };
};

/** What shows where a value isn't, or isn't one a node lays out (a list, an object). */
const NO_VALUE = "—";

/** A shown value as text. */
const textOf = (value: JsonValue | undefined): string => {
  if (value === undefined) {
    return NO_VALUE;
  }
  if (isText(value)) {
    return value;
  }
  if (isNumber(value)) {
    return formatNumberCellValue(value);
  }
  if (isBoolean(value)) {
    return value ? "Yes" : "No";
  }
  return NO_VALUE;
};

const ShownText = ({ value }: { value: string | DataRef }) => {
  const shown = useShown(value);
  return shown.status === "pending" ? (
    <Skeleton className="inline-block h-4 w-24 align-middle" />
  ) : (
    textOf(shown.value)
  );
};

const Notice = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

const GAPS = { lg: "gap-6", md: "gap-4", sm: "gap-2" } as const;

const Stack = ({ children, node }: { children: ReactNode; node: UiNodeOf<"stack"> }) => (
  <div
    className={cn(
      "flex",
      node.direction === "horizontal" ? "flex-row flex-wrap items-center" : "flex-col",
      GAPS[node.gap ?? "md"],
    )}
  >
    {children}
  </div>
);

const COLUMNS = {
  1: "sm:grid-cols-1",
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-4",
} as const;

const Grid = ({ children, node }: { children: ReactNode; node: UiNodeOf<"grid"> }) => (
  <div className={cn("grid grid-cols-1 gap-4", COLUMNS[node.columns])}>{children}</div>
);

const HEADINGS = {
  2: { Tag: "h2", className: "text-base font-semibold" },
  3: { Tag: "h3", className: "text-sm font-semibold" },
  4: { Tag: "h4", className: "text-sm font-medium text-muted-foreground" },
} as const;

const Heading = ({ node }: { node: UiNodeOf<"heading"> }) => {
  const { className, Tag } = HEADINGS[node.level ?? 2];
  return (
    <Tag className={className}>
      <ShownText value={node.text} />
    </Tag>
  );
};

const Text = ({ node }: { node: UiNodeOf<"text"> }) => (
  <p className={cn("text-sm", node.tone === "muted" && "text-muted-foreground")}>
    <ShownText value={node.text} />
  </p>
);

const SpecBadge = ({ node }: { node: UiNodeOf<"badge"> }) => (
  <Badge variant={node.variant ?? "default"}>
    <ShownText value={node.text} />
  </Badge>
);

const numberFormatOf = (node: UiNodeOf<"stat">): Intl.NumberFormatOptions => {
  switch (node.format) {
    case "currency": {
      return { currency: node.currency ?? "USD", style: "currency" };
    }
    case "percent": {
      return { style: "percent" };
    }
    case "number":
    case undefined: {
      return {};
    }
    default: {
      return node.format satisfies never;
    }
  }
};

/** A stat's value as text; null while its binding reads. */
const statText = (node: UiNodeOf<"stat">, shown: Shown) => {
  if (shown.status === "pending") {
    return null;
  }
  return isNumber(shown.value)
    ? formatNumberCellValue(shown.value, numberFormatOf(node))
    : NO_VALUE;
};

const Stat = ({ node }: { node: UiNodeOf<"stat"> }) => (
  <StatCard label={node.label} value={statText(node, useShown(node.value))} />
);

const recordPageSchema = z.object({
  rows: z.array(z.object({ id: z.string(), values: z.record(z.string(), jsonValueSchema) })),
});

type Records =
  | { status: "pending" }
  | { reason: string; status: "unavailable" }
  | {
      attributes: readonly Attribute[];
      object: CrmObject;
      rows: z.infer<typeof recordPageSchema>["rows"];
      status: "ready";
    };

/** The object a binding's input names (the slug, once its context is resolved), with its fields. */
const useBoundObject = (binding: BindingState | undefined) => {
  const { slug } = useHost();
  const objectRef = binding && binding.status !== "unavailable" ? binding.input.object : undefined;
  return useQuery(
    orpc.objects.get.queryOptions({
      input:
        objectRef !== undefined && isText(objectRef)
          ? { object: objectRef, workspace: slug }
          : skipToken,
    }),
  );
};

/** The records a `records.list` binding read, with the object they're of (its fields, titles). */
const useRecords = (key: string): Records => {
  const binding = useSpecScope().bindings.get(key);
  const schema = useBoundObject(binding);
  if (binding === undefined || binding.status === "unavailable") {
    return { reason: binding?.reason ?? `No binding ${key}`, status: "unavailable" };
  }
  if (binding.status === "error" || schema.isError) {
    return { reason: "Couldn't load", status: "unavailable" };
  }
  if (binding.status === "pending" || !schema.isSuccess) {
    return { status: "pending" };
  }
  const page = recordPageSchema.safeParse(binding.data);
  return page.success
    ? { ...schema.data, rows: page.data.rows, status: "ready" }
    : { reason: `${key} isn't a page of records`, status: "unavailable" };
};

const RecordsFallback = ({ records }: { records: Exclude<Records, { status: "ready" }> }) =>
  records.status === "pending" ? (
    <Skeleton className="h-16 w-full" />
  ) : (
    <Notice>{records.reason}</Notice>
  );

const RecordList = ({ node }: { node: UiNodeOf<"recordList"> }) => {
  const { fields } = useHost();
  const records = useRecords(node.data);
  if (records.status !== "ready") {
    return <RecordsFallback records={records} />;
  }
  const { attributes, object, rows } = records;
  if (rows.length === 0) {
    return <Notice>{node.empty ?? `No ${object.labelPlural.toLowerCase()}`}</Notice>;
  }
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {rows.map((row) => (
        <li key={row.id}>
          <RecordLink object={object} recordId={row.id} className="hover:underline">
            {recordTitle(object, attributes, row.values, fields.format)}
          </RecordLink>
        </li>
      ))}
    </ul>
  );
};

const RecordTable = ({ node }: { node: UiNodeOf<"recordTable"> }) => {
  const { fields } = useHost();
  const records = useRecords(node.data);
  if (records.status !== "ready") {
    return <RecordsFallback records={records} />;
  }
  const { attributes, object, rows } = records;
  if (rows.length === 0) {
    return <Notice>{node.empty ?? `No ${object.labelPlural.toLowerCase()}`}</Notice>;
  }
  const columns = node.columns.flatMap((ref) => findRef(attributes, ref) ?? []);
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">{object.labelSingular}</th>
            {columns.map((attribute) => (
              <th key={attribute.id} className="px-3 py-2 font-medium">
                {attribute.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t">
              <td className="px-3 py-2">
                <RecordLink object={object} recordId={row.id} className="hover:underline">
                  {recordTitle(object, attributes, row.values, fields.format)}
                </RecordLink>
              </td>
              {columns.map((attribute) => (
                <td key={attribute.id} className="px-3 py-2">
                  {fields.format(attribute, row.values[attribute.id])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/** What a `records.aggregate` binding answered, with the fields of its object that label it. */
const useAggregateBinding = (key: string): Aggregate => {
  const binding = useSpecScope().bindings.get(key);
  const schema = useBoundObject(binding);
  if (binding === undefined || binding.status === "unavailable") {
    return { reason: binding?.reason ?? `No binding ${key}`, status: "unavailable" };
  }
  if (binding.status === "error" || schema.isError) {
    return { reason: "Couldn't load", status: "unavailable" };
  }
  if (binding.status === "pending" || !schema.isSuccess) {
    return { status: "pending" };
  }
  const input = aggregateRecordsInput.safeParse(binding.input);
  const result = aggregateResultSchema.safeParse(binding.data);
  return input.success && result.success
    ? {
        attributes: schema.data.attributes,
        input: input.data,
        result: result.data,
        status: "ready",
      }
    : { reason: `${key} isn't an aggregate of records`, status: "unavailable" };
};

const SpecChart = ({ node }: { node: UiNodeOf<"chart"> }) => {
  const aggregate = useAggregateBinding(node.data);
  switch (aggregate.status) {
    case "pending": {
      return <Skeleton className="aspect-video w-full" />;
    }
    case "unavailable": {
      return <Notice>{aggregate.reason}</Notice>;
    }
    case "ready": {
      return (
        <AggregateResultChart
          attributes={aggregate.attributes}
          empty={node.empty}
          groupBy={aggregate.input.groupBy}
          kind={node.kind ?? "bar"}
          measures={aggregate.input.measures}
          result={aggregate.result}
        />
      );
    }
    default: {
      return aggregate satisfies never;
    }
  }
};

const SpecAggregateStat = ({ node }: { node: UiNodeOf<"aggregateStat"> }) => {
  const aggregate = useAggregateBinding(node.data);
  const { fields } = useHost();
  return <StatCard label={node.label} value={statValue(aggregate, fields.format, node.measure)} />;
};

const SpecLink = ({ node }: { node: UiNodeOf<"link"> }) => {
  const { slug } = useHost();
  const { to } = node;
  const className = "text-sm text-primary underline-offset-4 hover:underline";
  if ("href" in to) {
    return (
      <a href={to.href} target="_blank" rel="noopener noreferrer" className={className}>
        {node.label}
      </a>
    );
  }
  const href =
    "recordId" in to ? recordHref(slug, to.object, to.recordId) : objectHref(slug, to.object);
  return (
    <Link href={href} className={className}>
      {node.label}
    </Link>
  );
};

/**
 * The catalog's components: each node of a spec as the app's own UI draws it. A node type this
 * build lacks can't reach here: the spec's schema refuses it.
 */
export const SpecNode = ({ node }: { node: UiNode }): ReactNode => {
  switch (node.type) {
    case "stack":
    case "grid": {
      const children = node.children.map((child, index) => <SpecNode key={index} node={child} />);
      return node.type === "stack" ? (
        <Stack node={node}>{children}</Stack>
      ) : (
        <Grid node={node}>{children}</Grid>
      );
    }
    case "heading": {
      return <Heading node={node} />;
    }
    case "text": {
      return <Text node={node} />;
    }
    case "badge": {
      return <SpecBadge node={node} />;
    }
    case "stat": {
      return <Stat node={node} />;
    }
    case "recordList": {
      return <RecordList node={node} />;
    }
    case "recordTable": {
      return <RecordTable node={node} />;
    }
    case "link": {
      return <SpecLink node={node} />;
    }
    case "button": {
      return <SpecButton node={node} />;
    }
    case "chart": {
      return <SpecChart node={node} />;
    }
    case "aggregateStat": {
      return <SpecAggregateStat node={node} />;
    }
    default: {
      return node satisfies never;
    }
  }
};
