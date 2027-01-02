"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { isVisibleField } from "@repo/contract/field/field-schema";
import { formatCount } from "@repo/contract/text";
import { dayOf } from "@repo/contract/value/value-day";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { daysInReach } from "@repo/ui/lib/dot-stack";
import { lazy, useMemo, useState } from "react";

import { DotsFrame, FieldPicker } from "./dots-frame.tsx";
import { canColor, colorFieldOf, paintOf } from "./dots.ts";
import type { timelineOptions } from "./manifest.ts";
import { DOT_DATE_TYPES } from "./manifest.ts";
import { useViewDots } from "./use-view-dots.ts";

type TimelineViewProps = ViewTypeProps<typeof timelineOptions>;

const EVERY_DAY = { from: "0001-01-01", to: "9999-12-30" };

const DotTimeline = lazy(async () => {
  const charts = await import("@repo/ui/components/charts/dot-timeline");

  return { default: charts.DotTimeline };
});

const isDated = (field: Field) => DOT_DATE_TYPES.includes(field.type) && isVisibleField(field);

const RecordTimeline = ({
  dateField,
  fields,
  Header,
  object,
  onOptionsChange,
  options,
  query,
}: TimelineViewProps & { dateField: Field }) => {
  // oxlint-disable-next-line react/hook-use-state -- the day the view opened on: nothing sets it
  const [now] = useState(() => new Date().toISOString());
  const colorField = colorFieldOf(fields, options?.colorBy);

  const view = useViewDots({
    dateRange: { ...EVERY_DAY, field: dateField.id },
    cardFields: [dateField, colorField].filter((field) => field !== null),
    object,
    objectFields: fields,
    query: { ...query, sorts: [{ direction: "desc", field: dateField.id }] },
  });

  const { handleOpen, records, titleOf } = view;

  const dated = useMemo(() => {
    const paint = paintOf(colorField);
    const order = (colorField?.config.options ?? []).map(({ value }) => value);
    const rankOf = (group: string) => (order.includes(group) ? order.indexOf(group) : order.length);

    return records
      .flatMap((record) => {
        const day = dayOf(record.values[dateField.id], query.timeZone);

        return day === null
          ? []
          : [{ ...paint(record), day, id: record.id, label: titleOf(record) }];
      })
      .toSorted((a, b) => rankOf(a.group) - rankOf(b.group));
  }, [colorField, dateField, query.timeZone, records, titleOf]);

  const dots = useMemo(() => {
    const reached = daysInReach(dated.map(({ day }) => day));

    return dated.filter(({ day }) => reached.has(day));
  }, [dated]);

  const far = dated.length - dots.length;

  return (
    <>
      <Header>
        <FieldPicker
          fields={fields.filter(isDated)}
          label="Date"
          value={dateField.id}
          onPick={(picked) => {
            onOptionsChange({ ...options, dateField: picked ?? dateField.id });
          }}
        />
        <FieldPicker
          fields={fields.filter(canColor)}
          label="Color"
          value={colorField?.id}
          onPick={(colorBy) => {
            onOptionsChange({ ...options, colorBy, dateField: dateField.id });
          }}
        />
      </Header>
      <DotsFrame
        colorField={colorField}
        dots={dots}
        missing={
          far > 0
            ? `${formatCount(far)} dated centuries away from the rest, so not drawn.`
            : undefined
        }
        noun={`${object.labelPlural.toLowerCase()} on the timeline`}
        object={object}
        view={view}
      >
        {(room) => (
          <DotTimeline
            {...room}
            ariaLabel={`${object.labelPlural} over time`}
            describe={view.describe}
            dots={dots}
            today={dayOf(now, query.timeZone) ?? now.slice(0, 10)}
            onOpen={handleOpen}
          />
        )}
      </DotsFrame>
    </>
  );
};

export const TimelineView = (props: TimelineViewProps) => {
  const { fields, onOptionsChange, options, Original } = props;
  const dateField = fields.find((field) => field.id === options?.dateField);

  return dateField ? (
    <RecordTimeline {...props} dateField={dateField} />
  ) : (
    <Original
      notice={
        <span className="flex flex-wrap items-center gap-2">
          This timeline&apos;s date field is gone.
          <FieldPicker
            fields={fields.filter(isDated)}
            label="Date"
            value={undefined}
            onPick={(picked) => {
              if (picked !== undefined) {
                onOptionsChange({ ...options, dateField: picked });
              }
            }}
          />
        </span>
      }
    />
  );
};
