"use client";

import type { DataRecord } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { dayOf } from "@repo/contract/value/value-day";
import { valueText } from "@repo/contract/value/value-text";
import { definePluginApp, LoadMore, RecordLink, ViewRecords } from "@repo/plugin-sdk/app";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { Button } from "@repo/ui/components/button";
import { ItemSelect } from "@repo/ui/components/item-select";
import { cn } from "cn";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import type { calendarOptions } from "./manifest.ts";
import { manifest } from "./manifest.ts";
import { monthOf } from "./month.ts";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const CalendarView = ({
  fields,
  Header,
  object,
  onOptionsChange,
  options,
  query,
}: ViewTypeProps<typeof calendarOptions>) => {
  const [now, setNow] = useState(() => new Date().toISOString());
  const [delta, setDelta] = useState(0);
  const today = dayOf(now, query.timeZone) ?? now.slice(0, 10);
  const month = monthOf(today, delta);

  const choices = fields
    .filter(({ type, hidden }) => !hidden && (type === "date" || type === "timestamp"))
    .map(({ id, label }) => ({ label, value: id }));

  const field = choices.find(({ value }) => value === options?.dateField)?.value;

  return (
    <>
      <Header>
        <ItemSelect
          size="sm"
          aria-label="Calendar date field"
          items={choices}
          placeholder="Choose a date field"
          value={field ?? null}
          onValueChange={(dateField) => {
            onOptionsChange({ dateField });
          }}
        />
      </Header>
      {field === undefined ? (
        <p className="px-4 text-sm text-muted-foreground">
          {choices.length === 0
            ? "This object has no visible date or timestamp fields."
            : "Choose a date field to show records on the calendar."}
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
          <div className="mb-3 flex items-center gap-1">
            <h2 className="me-auto font-medium tabular-nums" aria-live="polite">
              {month.label}
            </h2>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setNow(new Date().toISOString());
                setDelta(0);
              }}
            >
              Today
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Previous month"
              onClick={() => {
                setDelta((n) => n - 1);
              }}
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Next month"
              onClick={() => {
                setDelta((n) => n + 1);
              }}
            >
              <ChevronRightIcon />
            </Button>
          </div>
          <ViewRecords
            object={object}
            query={query}
            dateRange={{ field, from: month.first, to: month.last }}
          >
            {({ rows, more }) => {
              const records = new Map<string, DataRecord[]>();

              for (const row of rows) {
                const day = dayOf(row.values[field], query.timeZone);

                if (day !== null) {
                  const events = records.get(day) ?? [];
                  events.push(row);
                  records.set(day, events);
                }
              }

              return (
                <>
                  {rows.length === 0 ? (
                    <p className="mb-3 text-sm text-muted-foreground">
                      No matching records this month.
                    </p>
                  ) : null}
                  <div className="grid min-w-[42rem] grid-cols-7 gap-px overflow-hidden rounded-card border bg-border">
                    {weekdays.map((weekday) => (
                      <div
                        key={weekday}
                        className="bg-muted px-2 py-1 text-xs font-medium text-muted-foreground"
                      >
                        {weekday}
                      </div>
                    ))}
                    {month.days.map((day, index) => (
                      <section
                        key={day}
                        aria-label={day}
                        style={index === 0 ? { gridColumnStart: month.offset + 1 } : undefined}
                        className="min-h-24 space-y-1 bg-background p-1"
                      >
                        <time
                          dateTime={day}
                          className={cn(
                            "flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
                            today === day && "bg-primary text-primary-foreground",
                          )}
                        >
                          {index + 1}
                        </time>
                        {records.get(day)?.map((row) => (
                          <RecordLink
                            key={row.id}
                            object={object}
                            recordId={row.id}
                            className="block truncate rounded bg-accent px-1.5 py-1 text-xs text-accent-foreground hover:underline"
                          >
                            {recordTitle(object, fields, row.values, (_, value) =>
                              valueText(value),
                            )}
                          </RecordLink>
                        ))}
                      </section>
                    ))}
                  </div>
                  {more.kind === "none" ? null : (
                    <div className="mt-3 flex justify-center">
                      <LoadMore more={more} />
                    </div>
                  )}
                </>
              );
            }}
          </ViewRecords>
        </div>
      )}
    </>
  );
};

export default definePluginApp(manifest, { viewTypes: { month: { Component: CalendarView } } });
