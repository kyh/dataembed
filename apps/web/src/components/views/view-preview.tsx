"use client";

import { isVisibleField } from "@repo/contract/field/field-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { Icon } from "@repo/ui/components/icon";
import { PreviewBar, PreviewText, PreviewWindow } from "@repo/ui/components/preview-window";
import { useQuery } from "@tanstack/react-query";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { formatFieldValue } from "#/components/fields/format-field-value.ts";
import { orpc } from "#/orpc/client.ts";

import {
  AppPreview,
  PREVIEW_COLUMN,
  PreviewChart,
  PreviewRows,
  PreviewTitle,
} from "./app-preview.tsx";
import type { ViewChoice } from "./use-views.ts";

const COLUMNS_DRAWN = 4;
const CARDS_DRAWN = 5;
const RECORDS_READ = 50;
const DOCUMENTS = [0, 1, 2, 3];
const DAYS = Array.from({ length: 35 }, (_, day) => day);

const ALIKE_AFTER = 20;

interface PreviewData {
  fields: readonly string[];
  groups: readonly { cards: readonly string[]; label: string }[];
  labels: readonly string[];
  slug: string;
}

const distinct = (titles: readonly string[]) => [
  ...new Map(titles.map((title) => [title.slice(0, ALIKE_AFTER), title])).values(),
];

/** An object's fields and first records, for the previews of all its views. */
export const usePreviewSource = (slug: string | null) => {
  const workspace = useWorkspaceSlug();

  const detail = useQuery({
    ...orpc.objects.get.queryOptions({ input: { object: slug ?? "", workspace } }),
    enabled: slug !== null,
  });

  const page = useQuery({
    ...orpc.records.list.queryOptions({
      input: { limit: RECORDS_READ, object: slug ?? "", workspace },
    }),
    enabled: slug !== null,
  });

  return { detail: detail.data ?? null, records: page.data?.records ?? [] };
};

const previewDataOf = (
  { detail, records }: ReturnType<typeof usePreviewSource>,
  options: JsonObject | undefined,
) => {
  if (detail === null) {
    return null;
  }

  const { object } = detail;
  const fields = detail.fields.filter(isVisibleField);

  const titled = records.map(({ values }) => ({
    title: recordTitle(object, fields, values, formatFieldValue),
    values,
  }));

  const set = new Set(Object.values(options ?? {}));
  const grouping = fields.find(({ id, type }) => type === "select" && set.has(id));

  const groups = (grouping?.config.options ?? [])
    .slice(0, COLUMNS_DRAWN)
    .map(({ label, value }) => ({
      cards: distinct(
        titled
          .filter(({ values }) => grouping !== undefined && values[grouping.id] === value)
          .map(({ title }) => title),
      ).slice(0, CARDS_DRAWN),
      label: label ?? value,
    }));

  return {
    fields: fields.map(({ label }) => label),
    groups,
    labels: distinct(titled.map(({ title }) => title)),
    slug: object.slug,
  } satisfies PreviewData;
};

const Table = ({ fields, labels }: PreviewData) => (
  <>
    <div className="flex h-9 shrink-0 items-center gap-8 border-b bg-fill-hover px-5 text-xs text-muted-foreground">
      {fields.slice(0, 6).map((field, index) => (
        <PreviewText
          key={field}
          index={index}
          className={index === 0 ? "w-48 shrink-0" : PREVIEW_COLUMN}
        >
          {field}
        </PreviewText>
      ))}
    </div>
    <PreviewRows columns={Math.min(fields.length, 6) - 1} first={labels} />
  </>
);

const Board = ({ groups }: PreviewData) => (
  <div className="flex gap-3 p-5">
    {groups.map(({ cards, label }, column) => (
      <div key={label} className="flex w-52 shrink-0 flex-col gap-2 rounded-card bg-fill-hover p-2">
        <PreviewText index={column * 2} tone="strong" className="mx-1.5 my-1">
          {label}
        </PreviewText>
        {cards.map((card, row) => (
          <div key={card} className="flex flex-col gap-2.5 raised p-3">
            <PreviewText index={column * 2 + row}>{card}</PreviewText>
            <PreviewBar className={row % 2 === 0 ? "w-20" : "w-28"} />
          </div>
        ))}
        {cards.length === 0 ? <PreviewBar variant="block" className="h-16" /> : null}
      </div>
    ))}
  </div>
);

const Chart = ({ labels }: PreviewData) => (
  <>
    <div className="border-b">
      <PreviewChart />
    </div>
    <PreviewRows first={labels} />
  </>
);

const Calendar = () => (
  <div className="grid grid-cols-7">
    {DAYS.map((day) => (
      <div key={day} className="flex h-24 flex-col gap-2 border-r border-b p-2.5">
        <PreviewBar className="w-3" />
        {day % 4 === 1 ? <PreviewBar variant="event" /> : null}
        {day % 9 === 3 ? <PreviewBar variant="event" /> : null}
      </div>
    ))}
  </div>
);

const Documents = ({ fields, labels }: PreviewData) => (
  <div className="flex flex-col gap-3 p-5">
    {DOCUMENTS.map((index) => (
      <div key={index} className="flex flex-col gap-2.5 raised p-4">
        {labels[index] === undefined ? (
          <PreviewBar className="my-1.5 w-36" />
        ) : (
          <PreviewText index={index} tone="strong">
            {labels[index]}
          </PreviewText>
        )}
        {fields.slice(1, 5).map((field, line) => (
          <span key={field} className="flex items-center gap-3 text-xs text-muted-foreground">
            <PreviewText index={index + line} className="w-28">
              {field}
            </PreviewText>
            <PreviewBar className={line % 2 === 0 ? "w-32" : "w-20"} />
          </span>
        ))}
      </div>
    ))}
  </div>
);

const Sql = ({ fields, slug }: PreviewData) => (
  <div className="flex min-h-0 flex-1">
    <div className="flex w-44 shrink-0 flex-col gap-4 border-r bg-fill-hover p-4">
      <PreviewText tone="strong">{slug}</PreviewText>
      {fields.slice(0, 9).map((field, index) => (
        <PreviewText key={field} index={index} tone="quiet">
          {field}
        </PreviewText>
      ))}
    </div>
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="border-b p-5 font-mono leading-6">
        <PreviewText>{`select * from ${slug}`}</PreviewText>
        <PreviewText index={3}>limit 100;</PreviewText>
      </div>
      <PreviewRows />
    </div>
  </div>
);

const drawingOf = (sketch: string, data: PreviewData) => {
  switch (sketch) {
    case "calendar/month": {
      return <Calendar />;
    }

    case "chart": {
      return <Chart {...data} />;
    }

    case "documents": {
      return <Documents {...data} />;
    }

    case "kanban/board": {
      return <Board {...data} />;
    }

    case "sql": {
      return <Sql {...data} />;
    }

    case "table": {
      return <Table {...data} />;
    }

    default: {
      return null;
    }
  }
};

/** A view before it is picked: its shape, with the records' own names in it. */
export const ViewPreview = ({
  choice,
  source,
}: {
  choice: Pick<ViewChoice, "icon" | "options" | "sketch" | "title">;
  source: ReturnType<typeof usePreviewSource>;
}) => {
  const data = previewDataOf(source, choice.options);
  const icon = <Icon name={choice.icon} className="size-4" />;
  const drawing = data === null ? null : drawingOf(choice.sketch, data);

  return drawing === null ? (
    <AppPreview icon={icon} rows={data?.labels} title={choice.title} />
  ) : (
    <PreviewWindow>
      <PreviewTitle icon={icon} title={choice.title} />
      {drawing}
    </PreviewWindow>
  );
};
