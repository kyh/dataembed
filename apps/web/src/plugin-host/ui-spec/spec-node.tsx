"use client";

import { findRef } from "@repo/contract/field/field-ref";
import type { Field } from "@repo/contract/field/field-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/field/select-options";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { DataRef, UiNode, UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { valueAt } from "@repo/contract/plugin/ui-spec";
import {
  aggregateRecordsInput,
  aggregateResultSchema,
} from "@repo/contract/record/aggregate-schema";
import type { CrmRecord } from "@repo/contract/record/record-schema";
import { crmRecordSchema } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";
import { objectHref, recordHref } from "@repo/contract/workspace/workspace-paths";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import { Link, RecordLink, useHost } from "@repo/plugin-sdk/app";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { joinReads, readStateOf, unreadable } from "@repo/plugin-sdk/read-state";
import { Badge } from "@repo/ui/components/badge";
import { Skeleton } from "@repo/ui/components/skeleton";
import { skipToken, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type { ReactNode } from "react";
import { z } from "zod";

import { ReadFallback } from "@/components/app/read-fallback";
import { AggregateResultChart } from "@/components/charts/aggregate-chart";
import { measureShown, NO_VALUE } from "@/components/charts/measure-text";
import { StatCard } from "@/components/charts/stat-card";
import type { Aggregate } from "@/components/charts/use-aggregate";
import { orpc } from "@/orpc/client";

import { SpecAsk } from "./spec-ask";
import { SpecButton } from "./spec-button";
import type { BindingState } from "./use-spec-data";
import { useBindings } from "./use-spec-data";

const isNumber = (value: JsonValue | DataRef | undefined): value is number =>
  typeof value === "number";

type Scalar = string | number | boolean | null;

const isScalar = (value: JsonValue): value is Scalar => value === null || typeof value !== "object";

const useShown = (value: string | number | DataRef) => {
  const bindingOf = useBindings();

  if (isText(value) || isNumber(value)) {
    return { data: value, kind: "ready" } satisfies ReadState<Scalar | undefined>;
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
    return { data: shown, kind: "ready" } satisfies ReadState<Scalar | undefined>;
  }

  const at = value.path === undefined ? value.$data : `${value.$data}.${value.path}`;

  return unreadable(
    `${at} is ${Array.isArray(shown) ? "a list" : "an object"}: point path at one value`,
  );
};

const textOf = (value: Scalar | undefined) => {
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
  2: { Tag: "h2", className: "font-heading text-base font-semibold" },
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

const numberFormatOf = (node: UiNodeOf<"stat">) => {
  switch (node.format) {
    case "currency": {
      return {
        currency: node.currency ?? DEFAULT_CURRENCY,
        style: "currency",
      } satisfies Intl.NumberFormatOptions;
    }

    case "percent": {
      return { style: "percent" } satisfies Intl.NumberFormatOptions;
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

const useBoundObject = (key: string, binding: BindingState) => {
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

  return object === null
    ? unreadable(`${key} names its object (a slug, or { "$context": "object" })`)
    : read;
};

const recordPageSchema = z.object({ records: z.array(crmRecordSchema) });

interface BoundRecords {
  fields: readonly Field[];
  object: CrmObject;
  records: readonly CrmRecord[];
}

const useBoundRecords = (key: string) => {
  const binding = useBindings()(key);
  const object = useBoundObject(key, binding);

  if (binding.status === "unavailable") {
    return unreadable(binding.reason);
  }

  return joinReads(binding.read, object, (answer, { fields, object: crmObject }) => {
    const page = recordPageSchema.safeParse(answer);

    return page.success
      ? { data: { fields, object: crmObject, records: page.data.records }, kind: "ready" }
      : unreadable(`${key} isn't a page of records`);
  }) satisfies ReadState<BoundRecords>;
};

const RecordList = ({ node }: { node: UiNodeOf<"recordList"> }) => {
  const host = useHost();
  const read = useBoundRecords(node.data);

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={<Skeleton className="h-16 w-full" />} />;
  }

  const { fields, object, records } = read.data;

  if (records.length === 0) {
    return <Notice>{node.empty ?? `No ${object.labelPlural.toLowerCase()}`}</Notice>;
  }

  return (
    <ul className="flex flex-col gap-1 text-sm">
      {records.map((record) => (
        <li key={record.id}>
          <RecordLink object={object} recordId={record.id} className="hover:underline">
            {recordTitle(object, fields, record.values, host.fields.format)}
          </RecordLink>
        </li>
      ))}
    </ul>
  );
};

const RecordTable = ({ node }: { node: UiNodeOf<"recordTable"> }) => {
  const host = useHost();
  const read = useBoundRecords(node.data);

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={<Skeleton className="h-16 w-full" />} />;
  }

  const { fields, object, records } = read.data;

  if (records.length === 0) {
    return <Notice>{node.empty ?? `No ${object.labelPlural.toLowerCase()}`}</Notice>;
  }

  const columns = node.columns.flatMap((ref) => findRef(fields, ref) ?? []);

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">{object.labelSingular}</th>
            {columns.map((field) => (
              <th key={field.id} className="px-3 py-2 font-medium">
                {field.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.map((record) => (
            <tr key={record.id} className="border-t">
              <td className="px-3 py-2">
                <RecordLink object={object} recordId={record.id} className="hover:underline">
                  {recordTitle(object, fields, record.values, host.fields.format)}
                </RecordLink>
              </td>
              {columns.map((field) => (
                <td key={field.id} className="px-3 py-2">
                  {host.fields.format(field, record.values[field.id])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const useBoundAggregate = (key: string) => {
  const binding = useBindings()(key);
  const object = useBoundObject(key, binding);

  if (binding.status === "unavailable") {
    return unreadable(binding.reason);
  }

  const input = aggregateRecordsInput.safeParse(binding.input);

  return joinReads(binding.read, object, (answer, { fields }) => {
    const result = aggregateResultSchema.safeParse(answer);

    return input.success && result.success
      ? { data: { fields, input: input.data, result: result.data }, kind: "ready" }
      : unreadable(`${key} isn't an aggregate of records`);
  }) satisfies Aggregate;
};

const SpecChart = ({ node }: { node: UiNodeOf<"chart"> }) => (
  <AggregateResultChart
    aggregate={useBoundAggregate(node.data)}
    empty={node.empty}
    kind={node.kind ?? "bar"}
  />
);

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
      <Link href={recordHref(slug, to.object, to.recordId)} className={className}>
        {node.label}
      </Link>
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
export const SpecNode = ({ node }: { node: UiNode }) => {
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

    case "ask": {
      return <SpecAsk node={node} />;
    }

    default: {
      return node satisfies never;
    }
  }
};
