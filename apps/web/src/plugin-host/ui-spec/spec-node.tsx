"use client";

import { findRef } from "@repo/contract/field/field-ref";
import type { Field } from "@repo/contract/field/field-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PageOpen, UiNode, UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { bindingKeysOf } from "@repo/contract/plugin/ui-spec";
import { plotted } from "@repo/contract/record/aggregate-series";
import type { CrmRecord, ReferenceLabels } from "@repo/contract/record/record-schema";
import {
  crmRecordSchema,
  referenceIdOf,
  referenceLabelOf,
  referenceLabelsSchema,
} from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";
import { objectHref, pageHref, recordHref } from "@repo/contract/workspace/workspace-paths";
import { SelectOptionBadge } from "@repo/datagrid/components/data-grid/select-option-badge";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import { Link, RecordLink, useHost } from "@repo/plugin-sdk/app";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { joinReads, unreadable } from "@repo/plugin-sdk/read-state";
import { Badge } from "@repo/ui/components/badge";
import { Progress, ProgressLabel } from "@repo/ui/components/progress";
import { Separator } from "@repo/ui/components/separator";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { cn } from "cn";
import { CircleAlertIcon, InfoIcon, SparklesIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { z } from "zod";

import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { AggregateResultChart } from "#/components/charts/aggregate-chart.tsx";
import { measureShown, NO_VALUE } from "#/components/charts/measure-text.ts";
import { StatCard } from "#/components/charts/stat-card.tsx";
import type { AggregateAnswer } from "#/components/charts/use-aggregate.ts";

import { isNumber, numberOf, ShownText, textOf, useShown } from "./shown-value.tsx";
import { SpecAsk } from "./spec-ask.tsx";
import { SpecButton } from "./spec-button.tsx";
import {
  ChangeBadge,
  SpecBars,
  SpecCohorts,
  SpecDistribution,
  SpecDonut,
  SpecDumbbell,
  SpecFlow,
  SpecFunnel,
  SpecGeoMap,
  SpecHeatmap,
  SpecIntervals,
  SpecKeyValues,
  SpecKpi,
  SpecKpis,
  SpecLeaderboard,
  SpecPointMap,
  SpecScatter,
  SpecSegmentedBar,
  SpecSmallMultiples,
  SpecTable,
  SpecTimeline,
  SpecTimeSeries,
  SpecTreemap,
  SpecWaterfall,
  useShownChange,
} from "./spec-dashboard.tsx";
import { PeriodFilter, SelectFilter } from "./spec-filters.tsx";
import { formatsOf } from "./spec-format.ts";
import { offReason, useBoundAggregate, useBoundObject } from "./use-bound-rows.ts";
import type { SpecSource } from "./use-spec-data.ts";
import { useBindings, useSpecParams, useSpecSource } from "./use-spec-data.ts";

type LeafNode = Exclude<UiNode, { type: "card" | "grid" | "section" | "stack" | "tabs" }>;

const DASHBOARD_TYPES = [
  "kpi",
  "kpis",
  "periodFilter",
  "selectFilter",
  "keyValues",
  "table",
  "timeSeries",
  "smallMultiples",
  "timeline",
  "bars",
  "leaderboard",
  "dumbbell",
  "distribution",
  "intervals",
  "donut",
  "segmentedBar",
  "treemap",
  "waterfall",
  "funnel",
  "flow",
  "scatter",
  "heatmap",
  "cohorts",
  "geoMap",
  "pointMap",
] as const;

type DashboardNode = Extract<UiNode, { type: (typeof DASHBOARD_TYPES)[number] }>;

type ChartNode = Exclude<
  DashboardNode,
  {
    type:
      | "bars"
      | "dumbbell"
      | "keyValues"
      | "kpi"
      | "kpis"
      | "leaderboard"
      | "periodFilter"
      | "selectFilter"
      | "smallMultiples"
      | "table"
      | "timeSeries"
      | "timeline";
  }
>;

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

const Stat = ({ node }: { node: UiNodeOf<"stat"> }) => {
  const read = useShownChange(node.value, node.previous);
  const { format } = formatsOf(node.format, node.currency);

  return (
    <StatCard
      renderChange={({ before, shown }) => {
        const value = numberOf(shown);

        return value === null ? null : (
          <ChangeBadge
            format={node.format}
            goodWhen={node.goodWhen}
            previous={before}
            value={value}
          />
        );
      }}
      label={node.label}
      show={({ shown }) => {
        const value = numberOf(shown);

        return value === null ? textOf(shown) : format(value);
      }}
      state={read}
    />
  );
};

const recordPageSchema = z.object({
  records: z.array(crmRecordSchema),
  referenceLabels: referenceLabelsSchema.default({}),
});

const oneRecordSchema = z.object({
  record: crmRecordSchema,
  referenceLabels: referenceLabelsSchema.default({}),
});

interface BoundRecords {
  fields: readonly Field[];
  object: CrmObject;
  records: readonly CrmRecord[];
  referenceLabels: ReferenceLabels;
}

const useBoundRecords = (key: string) => {
  const binding = useBindings()(key);
  const object = useBoundObject(key, binding);

  if (binding.status !== "readable") {
    return unreadable(binding.status === "off" ? offReason(key) : binding.reason);
  }

  return joinReads(binding.read, object, (answer, { fields, object: crmObject }) => {
    const page = recordPageSchema.safeParse(answer);

    return page.success
      ? { data: { fields, object: crmObject, ...page.data }, kind: "ready" }
      : unreadable(`${key} isn't a page of records`);
  }) satisfies ReadState<BoundRecords>;
};

const useBoundRecord = (key: string) => {
  const binding = useBindings()(key);
  const object = useBoundObject(key, binding);

  if (binding.status !== "readable") {
    return unreadable(binding.status === "off" ? offReason(key) : binding.reason);
  }

  return joinReads(binding.read, object, (answer, { fields }) => {
    const one = oneRecordSchema.safeParse(answer);

    return one.success
      ? { data: { fields, ...one.data }, kind: "ready" }
      : unreadable(`${key} isn't one record`);
  });
};

const optionsOf = (value: JsonValue | undefined) => {
  if (value === undefined) {
    return [];
  }

  if (isText(value)) {
    return [value];
  }

  return Array.isArray(value) ? value.filter(isText) : [];
};

const SpecFieldValue = ({
  field,
  referenceLabels,
  value,
}: {
  field: Field;
  referenceLabels: ReferenceLabels;
  value: JsonValue | undefined;
}) => {
  const host = useHost();
  const { options, reference } = field.config;

  if (options !== undefined && (field.type === "select" || field.type === "multi_select")) {
    return (
      <span className="inline-flex flex-wrap gap-1">
        {optionsOf(value).map((shown) => {
          const option = options.find((candidate) => candidate.value === shown);

          return (
            <SelectOptionBadge key={shown} color={option?.color}>
              {option?.label ?? shown}
            </SelectOptionBadge>
          );
        })}
      </span>
    );
  }

  const id = reference === undefined ? null : referenceIdOf(value);

  if (reference !== undefined && id !== null) {
    return referenceLabelOf(referenceLabels, reference.targetObjectId, id);
  }

  return host.fields.format(field, value) || NO_VALUE;
};

const buildPrompt = (
  source: SpecSource,
  page: string,
  build: string,
  param: { name: string; object: CrmObject } | null,
) => {
  const takes =
    param === null ? "" : ` It shows one ${param.object.labelSingular.toLowerCase()} at a time.`;

  return `Build the “${page}” page that ${source.part.title} in ${source.pluginName} links to. ${build}${takes}`;
};

const LINK_CLASS = "text-primary underline-offset-4 hover:underline";

const PageLinkOrBuild = ({
  build,
  children,
  className,
  page,
  param,
  params,
}: {
  build: string | undefined;
  children: ReactNode;
  className?: string;
  page: string;
  param: { name: string; object: CrmObject } | null;
  params: Readonly<Record<string, string>>;
}) => {
  const { askCopilot, slug } = useHost();
  const source = useSpecSource();

  if (source !== null && source.pages.has(page)) {
    return (
      <Link href={pageHref(slug, source.pluginId, page, params)} className={className}>
        {children}
      </Link>
    );
  }

  if (source === null || build === undefined) {
    return <span title={`No page ${page} yet`}>{children}</span>;
  }

  return (
    <button
      type="button"
      title="Not built yet: ask the copilot to build it"
      className={cn("inline-flex items-center gap-1 text-start", className)}
      onClick={() => {
        askCopilot(buildPrompt(source, page, build, param));
      }}
    >
      {children}
      <SparklesIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
};

const RecordOpen = ({
  children,
  object,
  open,
  recordId,
}: {
  children: ReactNode;
  object: CrmObject;
  open: PageOpen | undefined;
  recordId: string;
}) =>
  open === undefined ? (
    <RecordLink object={object} recordId={recordId} className="hover:underline">
      {children}
    </RecordLink>
  ) : (
    <PageLinkOrBuild
      build={open.build}
      className="hover:underline"
      page={open.page}
      param={{ name: open.param, object }}
      params={{ [open.param]: recordId }}
    >
      {children}
    </PageLinkOrBuild>
  );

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
          <RecordOpen object={object} open={node.open} recordId={record.id}>
            {recordTitle(object, fields, record.values, host.fields.format)}
          </RecordOpen>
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

  const { fields, object, records, referenceLabels } = read.data;

  if (records.length === 0) {
    return <Notice>{node.empty ?? `No ${object.labelPlural.toLowerCase()}`}</Notice>;
  }

  const columns = node.columns
    .flatMap((ref) => findRef(fields, ref) ?? [])
    .filter((field) => field.id !== object.labelFieldId);

  return (
    <div className="overflow-x-auto rounded-card border bg-fill-hover">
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
                <RecordOpen object={object} open={node.open} recordId={record.id}>
                  {recordTitle(object, fields, record.values, host.fields.format)}
                </RecordOpen>
              </td>
              {columns.map((field) => (
                <td key={field.id} className="px-3 py-2">
                  <SpecFieldValue
                    field={field}
                    referenceLabels={referenceLabels}
                    value={record.values[field.id]}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const SpecChart = ({ node }: { node: UiNodeOf<"chart"> }) => (
  <AggregateResultChart
    aggregate={useBoundAggregate(node.data)}
    className="flex-1"
    empty={node.empty}
    kind={node.kind ?? "bar"}
  />
);

const measuredOf = (answer: AggregateAnswer, index: number) =>
  plotted(answer.result.groups[0]?.values[index]) ??
  (answer.input.measures[index]?.fn === "sum" ? 0 : null);

const SpecAggregateStat = ({ node }: { node: UiNodeOf<"aggregateStat"> }) => {
  const aggregate = useBoundAggregate(node.data);
  const before = useBoundAggregate(node.previous ?? node.data);
  const { fields } = useHost();
  const index = node.measure ?? 0;

  const previous =
    node.previous !== undefined && before.kind === "ready" ? measuredOf(before.data, index) : null;

  return (
    <StatCard
      renderChange={(answer) => {
        const value = measuredOf(answer, index);

        return value === null ? null : (
          <ChangeBadge format={undefined} goodWhen={undefined} previous={previous} value={value} />
        );
      }}
      label={node.label}
      show={(answer) => measureShown(answer, fields.format, node.measure)}
      state={aggregate}
    />
  );
};

const PageLink = ({
  label,
  to,
}: {
  label: string;
  to: Extract<UiNodeOf<"link">["to"], { page: string }>;
}) => {
  const shown = useSpecParams();

  const params = Object.fromEntries(
    Object.entries(to.params ?? {}).flatMap(([name, value]) => {
      const given = isText(value) ? value : shown[value.$param];

      return given === undefined ? [] : [[name, given]];
    }),
  );

  return (
    <PageLinkOrBuild
      build={to.build}
      className={cn("text-sm", LINK_CLASS)}
      page={to.page}
      param={null}
      params={params}
    >
      {label}
    </PageLinkOrBuild>
  );
};

const SpecLink = ({ node }: { node: UiNodeOf<"link"> }) => {
  const { slug } = useHost();
  const { to } = node;
  const className = cn("text-sm", LINK_CLASS);

  if ("page" in to) {
    return <PageLink label={node.label} to={to} />;
  }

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

const RecordFields = ({ node }: { node: UiNodeOf<"recordFields"> }) => {
  const read = useBoundRecord(node.data);

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={<Skeleton className="h-24 w-full" />} />;
  }

  const { fields, record, referenceLabels } = read.data;

  const shown =
    node.fields === undefined
      ? fields.filter((field) => !field.hidden && !field.missing)
      : node.fields.flatMap((ref) => findRef(fields, ref) ?? []);

  return (
    <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-2 text-sm">
      {shown.map((field) => (
        <div key={field.id} className="contents">
          <dt className="truncate text-muted-foreground">{field.label}</dt>
          <dd className="min-w-0 break-words">
            <SpecFieldValue
              field={field}
              referenceLabels={referenceLabels}
              value={record.values[field.id]}
            />
          </dd>
        </div>
      ))}
    </dl>
  );
};

const SPANS = {
  1: "",
  2: "sm:col-span-2",
  3: "sm:col-span-3",
  4: "sm:col-span-4",
} as const;

const SpecSection = ({ children, node }: { children: ReactNode; node: UiNodeOf<"section"> }) => (
  <section className="flex flex-col gap-4">
    {node.title === undefined && node.description === undefined ? null : (
      <header className="flex flex-col gap-0.5">
        {node.title === undefined ? null : (
          <h2 className="font-heading text-base font-semibold">
            <ShownText value={node.title} />
          </h2>
        )}
        {node.description === undefined ? null : (
          <p className="text-sm text-muted-foreground">
            <ShownText value={node.description} />
          </p>
        )}
      </header>
    )}
    {children}
  </section>
);

const SpecCard = ({ children, node }: { children: ReactNode; node: UiNodeOf<"card"> }) => (
  <section
    className={cn(
      "flex min-w-0 flex-col gap-3 rounded-card border bg-fill-hover p-4",
      SPANS[node.span ?? 1],
    )}
  >
    {node.title === undefined && node.description === undefined ? null : (
      <header className="flex flex-col gap-0.5">
        {node.title === undefined ? null : (
          <h3 className="text-sm font-medium">
            <ShownText value={node.title} />
          </h3>
        )}
        {node.description === undefined ? null : (
          <p className="text-xs text-muted-foreground">
            <ShownText value={node.description} />
          </p>
        )}
      </header>
    )}
    <div className="flex flex-1 flex-col gap-4">{children}</div>
  </section>
);

const SpecTabs = ({ node, path }: { node: UiNodeOf<"tabs">; path: string }) => (
  <Tabs defaultValue={0} className="gap-3">
    <TabsList variant="line">
      {node.tabs.map((tab, index) => (
        <TabsTrigger key={index} value={index}>
          {tab.label}
        </TabsTrigger>
      ))}
    </TabsList>
    {node.tabs.map((tab, index) => (
      <TabsContent key={index} value={index}>
        <SpecNode node={tab.content} path={`${path}.tabs[${index}].content`} />
      </TabsContent>
    ))}
  </Tabs>
);

const SpecTag = ({ node }: { node: UiNodeOf<"tag"> }) => (
  <SelectOptionBadge color={node.color ?? "gray"} className="w-fit">
    <ShownText value={node.text} />
  </SelectOptionBadge>
);

const SpecProgress = ({ node }: { node: UiNodeOf<"progress"> }) => {
  const value = useShown(node.value);
  const max = useShown(node.max ?? 100);

  const read = joinReads(value, max, (shownValue, shownMax) =>
    isNumber(shownValue) && isNumber(shownMax) && shownMax > 0
      ? {
          data: { max: shownMax, value: Math.min(Math.max(shownValue, 0), shownMax) },
          kind: "ready",
        }
      : unreadable(`${node.label} needs a number and a max above 0`),
  ) satisfies ReadState<{ max: number; value: number }>;

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={<Skeleton className="h-8 w-full" />} />;
  }

  return (
    <Progress value={read.data.value} max={read.data.max} className="gap-2">
      <ProgressLabel className="flex-1 text-sm font-normal">{node.label}</ProgressLabel>
      <span className="text-sm text-muted-foreground tabular-nums">
        {formatNumberCellValue(read.data.value / read.data.max, { style: "percent" })}
      </span>
    </Progress>
  );
};

const CALLOUT_TONES = {
  default: { className: "bg-muted", Icon: InfoIcon },
  destructive: { className: "bg-destructive/10 text-destructive", Icon: CircleAlertIcon },
  warning: {
    className: "bg-amber-500/10 text-amber-900 dark:text-amber-200",
    Icon: TriangleAlertIcon,
  },
} as const;

const SpecCallout = ({ node }: { node: UiNodeOf<"callout"> }) => {
  const { className, Icon } = CALLOUT_TONES[node.tone ?? "default"];

  return (
    <div role="note" className={cn("flex gap-2.5 rounded-lg px-3 py-2.5 text-sm", className)}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-0.5">
        {node.title === undefined ? null : <p className="font-medium">{node.title}</p>}
        <p className={cn(node.title !== undefined && "opacity-80")}>
          <ShownText value={node.text} />
        </p>
      </div>
    </div>
  );
};

const SpecDashboardLeaf = ({ node }: { node: DashboardNode }) => {
  switch (node.type) {
    case "kpi": {
      return <SpecKpi node={node} />;
    }

    case "kpis": {
      return <SpecKpis node={node} />;
    }

    case "periodFilter": {
      return <PeriodFilter node={node} />;
    }

    case "selectFilter": {
      return <SelectFilter node={node} />;
    }

    case "keyValues": {
      return <SpecKeyValues node={node} />;
    }

    case "table": {
      return <SpecTable node={node} />;
    }

    case "timeSeries": {
      return <SpecTimeSeries node={node} />;
    }

    case "smallMultiples": {
      return <SpecSmallMultiples node={node} />;
    }

    case "timeline": {
      return <SpecTimeline node={node} />;
    }

    case "bars": {
      return <SpecBars node={node} />;
    }

    case "leaderboard": {
      return <SpecLeaderboard node={node} />;
    }

    case "dumbbell": {
      return <SpecDumbbell node={node} />;
    }

    default: {
      return <SpecChartLeaf node={node} />;
    }
  }
};

const SpecChartLeaf = ({ node }: { node: ChartNode }) => {
  switch (node.type) {
    case "distribution": {
      return <SpecDistribution node={node} />;
    }

    case "intervals": {
      return <SpecIntervals node={node} />;
    }

    case "donut": {
      return <SpecDonut node={node} />;
    }

    case "segmentedBar": {
      return <SpecSegmentedBar node={node} />;
    }

    case "treemap": {
      return <SpecTreemap node={node} />;
    }

    case "waterfall": {
      return <SpecWaterfall node={node} />;
    }

    case "funnel": {
      return <SpecFunnel node={node} />;
    }

    case "flow": {
      return <SpecFlow node={node} />;
    }

    case "scatter": {
      return <SpecScatter node={node} />;
    }

    case "heatmap": {
      return <SpecHeatmap node={node} />;
    }

    case "cohorts": {
      return <SpecCohorts node={node} />;
    }

    case "geoMap": {
      return <SpecGeoMap node={node} />;
    }

    case "pointMap": {
      return <SpecPointMap node={node} />;
    }

    default: {
      return node satisfies never;
    }
  }
};

const SpecLeaf = ({ node }: { node: LeafNode }) => {
  switch (node.type) {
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

    case "separator": {
      return <Separator />;
    }

    case "tag": {
      return <SpecTag node={node} />;
    }

    case "recordFields": {
      return <RecordFields node={node} />;
    }

    case "progress": {
      return <SpecProgress node={node} />;
    }

    case "callout": {
      return <SpecCallout node={node} />;
    }

    default: {
      return <SpecDashboardLeaf node={node} />;
    }
  }
};

const SpecBody = ({ node, path }: { node: UiNode; path: string }) => {
  const children = (list: readonly UiNode[]) =>
    list.map((child, index) => (
      <SpecNode key={index} node={child} path={`${path}.children[${index}]`} />
    ));

  switch (node.type) {
    case "stack": {
      return <Stack node={node}>{children(node.children)}</Stack>;
    }

    case "grid": {
      return <Grid node={node}>{children(node.children)}</Grid>;
    }

    case "card": {
      return <SpecCard node={node}>{children(node.children)}</SpecCard>;
    }

    case "section": {
      return <SpecSection node={node}>{children(node.children)}</SpecSection>;
    }

    case "tabs": {
      return <SpecTabs node={node} path={path} />;
    }

    default: {
      return <SpecLeaf node={node} />;
    }
  }
};

const valueNameOf = (node: UiNode) => {
  switch (node.type) {
    case "donut":
    case "treemap":
    case "waterfall":
    case "geoMap":
    case "heatmap":
    case "leaderboard":
    case "segmentedBar":
    case "funnel":
    case "flow":
    case "cohorts": {
      return node.value;
    }

    default: {
      return null;
    }
  }
};

const labelNameOf = (node: UiNode) => {
  switch (node.type) {
    case "aggregateStat":
    case "button":
    case "kpi":
    case "link":
    case "progress":
    case "selectFilter":
    case "stat": {
      return node.label;
    }

    case "timeSeries":
    case "bars": {
      return node.series.map((entry) => entry.label ?? entry.column).join(", ");
    }

    default: {
      return valueNameOf(node);
    }
  }
};

const nameOf = (node: UiNode) => {
  switch (node.type) {
    case "card":
    case "section": {
      return node.title !== undefined && isText(node.title) ? node.title : null;
    }

    case "heading": {
      return isText(node.text) ? node.text : null;
    }

    case "periodFilter": {
      return node.label ?? null;
    }

    case "kpis": {
      return node.items.map((item) => item.label).join(", ");
    }

    case "callout": {
      return node.title ?? null;
    }

    default: {
      return labelNameOf(node);
    }
  }
};

/**
 * The catalog's components: each node of a spec as the app's own UI draws it, marked with where it
 * sits (`root.children[1]`) for "Change this…". A node type this build lacks can't reach here: the
 * spec's schema refuses it.
 */
export const SpecNode = ({ node, path }: { node: UiNode; path: string }) => (
  <div
    className="contents"
    data-spec-bindings={bindingKeysOf(node).join(" ") || undefined}
    data-spec-name={nameOf(node)}
    data-spec-path={path}
    data-spec-type={node.type}
  >
    <SpecBody node={node} path={path} />
  </div>
);
