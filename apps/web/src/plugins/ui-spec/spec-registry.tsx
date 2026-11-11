"use client";

import type { ReactNode } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { z } from "zod";

import { findRef } from "@repo/contract/crm/attribute-ref";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/crm/select-options";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isText, jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { CrmObject, ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { DataRef, UiNode, UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { valueAt } from "@repo/contract/plugin/ui-spec";
import {
  aggregateRecordsInput,
  aggregateResultSchema,
} from "@repo/contract/record/aggregate-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import { Link, RecordLink, useHost } from "@repo/plugin-sdk/app";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { joinReads, readStateOf, unreadable } from "@repo/plugin-sdk/read-state";
import { Badge } from "@repo/ui/components/badge";
import { Skeleton } from "@repo/ui/components/skeleton";
import { ReadFallback } from "@/components/app/read-fallback";
import { AggregateResultChart } from "@/components/charts/aggregate-chart";
import { measureShown } from "@/components/charts/aggregate-stat";
import { NO_VALUE } from "@/components/charts/measure-text";
import { StatCard } from "@/components/charts/stat-card";
import type { Aggregate } from "@/components/charts/use-aggregate";
import { RecordPeekLink } from "@/components/record/record-peek";
import { orpc } from "@/orpc/client";

import { SpecButton } from "./spec-button";
import type { BindingState } from "./use-spec-data";
import { useBindings } from "./use-spec-data";

const isNumber = (value: JsonValue | DataRef | undefined): value is number =>
  typeof value === "number";

/** What a `$data` ref shows: one value, or nothing where its binding holds none. */
type Scalar = string | number | boolean | null;

const isScalar = (value: JsonValue): value is Scalar => value === null || typeof value !== "object";

/** A literal shows at once; a ref shows its binding's read, or says to point it at one value. */
const useShown = (value: string | number | DataRef): ReadState<Scalar | undefined> => {
  const bindingOf = useBindings();
  if (isText(value) || isNumber(value)) {
    return { data: value, kind: "ready" };
  }
  const binding = bindingOf(value.$data);
  if (binding.status === "unavailable") {
    return unreadable(binding.reason);
  }
  if (binding.read.kind !== "ready") {
    return binding.read;
  }
  const shown = valueAt(binding.read.data, value.path);
  if (shown === undefined || isScalar(shown)) {
    return { data: shown, kind: "ready" };
  }
  const at = value.path === undefined ? value.$data : `${value.$data}.${value.path}`;
  return unreadable(
    `${at} is ${Array.isArray(shown) ? "a list" : "an object"}: point path at one value`,
  );
};

/** NO_VALUE only where the value is empty. */
const textOf = (value: Scalar | undefined): string => {
  if (value === undefined || value === null) {
    return NO_VALUE;
  }
  if (isNumber(value)) {
    return formatNumberCellValue(value);
  }
  if (isText(value)) {
    return value;
  }
  return value ? "Yes" : "No";
};

const ShownText = ({ value }: { value: string | DataRef }) => {
  const shown = useShown(value);
  return shown.kind === "ready" ? (
    textOf(shown.data)
  ) : (
    <ReadFallback
      read={shown}
      loading={<Skeleton className="inline-block h-4 w-24 align-middle" />}
    />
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
      return { currency: node.currency ?? DEFAULT_CURRENCY, style: "currency" };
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

const Stat = ({ node }: { node: UiNodeOf<"stat"> }) => {
  const shown = useShown(node.value);
  return (
    <StatCard
      label={node.label}
      show={(value) =>
        isNumber(value) ? formatNumberCellValue(value, numberFormatOf(node)) : textOf(value)
      }
      state={shown}
    />
  );
};

/** The object a records binding names, read with its fields; always one query, whatever the binding. */
const useBoundObject = (key: string, binding: BindingState): ReadState<ObjectWithSchema> => {
  const { slug } = useHost();
  const named = binding.status === "readable" ? binding.input.object : undefined;
  const object = named !== undefined && isText(named) ? named : null;
  const read = readStateOf(
    useQuery(
      orpc.objects.get.queryOptions({
        input: object === null ? skipToken : { object, workspace: slug },
      }),
    ),
  );
  if (binding.status === "unavailable") {
    return unreadable(binding.reason);
  }
  return object === null
    ? unreadable(`${key} names its object (a slug, or { "$context": "object" })`)
    : read;
};

const recordPageSchema = z.object({
  rows: z.array(z.object({ id: z.string(), values: z.record(z.string(), jsonValueSchema) })),
});

interface BoundRecords {
  attributes: readonly Attribute[];
  object: CrmObject;
  rows: z.infer<typeof recordPageSchema>["rows"];
}

const useBoundRecords = (key: string): ReadState<BoundRecords> => {
  const binding = useBindings()(key);
  const object = useBoundObject(key, binding);
  if (binding.status === "unavailable") {
    return unreadable(binding.reason);
  }
  return joinReads(binding.read, object, (answer, { attributes, object: crmObject }) => {
    const page = recordPageSchema.safeParse(answer);
    return page.success
      ? { data: { attributes, object: crmObject, rows: page.data.rows }, kind: "ready" }
      : unreadable(`${key} isn't a page of records`);
  });
};

const RecordList = ({ node }: { node: UiNodeOf<"recordList"> }) => {
  const { fields } = useHost();
  const records = useBoundRecords(node.data);
  if (records.kind !== "ready") {
    return <ReadFallback read={records} loading={<Skeleton className="h-16 w-full" />} />;
  }
  const { attributes, object, rows } = records.data;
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
  const records = useBoundRecords(node.data);
  if (records.kind !== "ready") {
    return <ReadFallback read={records} loading={<Skeleton className="h-16 w-full" />} />;
  }
  const { attributes, object, rows } = records.data;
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

const useBoundAggregate = (key: string): Aggregate => {
  const binding = useBindings()(key);
  const object = useBoundObject(key, binding);
  if (binding.status === "unavailable") {
    return unreadable(binding.reason);
  }
  const input = aggregateRecordsInput.safeParse(binding.input);
  return joinReads(binding.read, object, (answer, { attributes }) => {
    const result = aggregateResultSchema.safeParse(answer);
    return input.success && result.success
      ? { data: { attributes, input: input.data, result: result.data }, kind: "ready" }
      : unreadable(`${key} isn't an aggregate of records`);
  });
};

const SpecChart = ({ node }: { node: UiNodeOf<"chart"> }) => {
  const aggregate = useBoundAggregate(node.data);
  if (aggregate.kind !== "ready") {
    return <ReadFallback read={aggregate} loading={<Skeleton className="aspect-video w-full" />} />;
  }
  const { attributes, input, result } = aggregate.data;
  return (
    <AggregateResultChart
      attributes={attributes}
      empty={node.empty}
      groupBy={input.groupBy}
      kind={node.kind ?? "bar"}
      measures={input.measures}
      result={result}
    />
  );
};

const SpecAggregateStat = ({ node }: { node: UiNodeOf<"aggregateStat"> }) => {
  const aggregate = useBoundAggregate(node.data);
  const { fields } = useHost();
  return (
    <StatCard
      label={node.label}
      show={(answer) => measureShown(answer, fields.format, node.measure)}
      state={aggregate}
    />
  );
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
  if ("recordId" in to) {
    return (
      <RecordPeekLink object={to.object} recordId={to.recordId} className={className}>
        {node.label}
      </RecordPeekLink>
    );
  }
  return (
    <Link href={objectHref(slug, to.object)} className={className}>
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
