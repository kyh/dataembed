"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { recordsChanged } from "@repo/contract/object/object-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";
import { countLabel } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { formatCount } from "@repo/contract/text";
import { isText } from "@repo/contract/value/value-schema";
import {
  FieldInput,
  FieldValue,
  LoadMore,
  ReadFallback,
  RecordLink,
  useFieldValueContext,
  useHost,
} from "@repo/plugin-sdk/app";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Icon } from "@repo/ui/components/icon";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Kbd } from "@repo/ui/components/kbd";
import { useKeysWithin } from "@repo/ui/hooks/use-keys-within";
import { cn } from "cn";
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, LockIcon } from "lucide-react";
import { useRef } from "react";
import type { ReactNode } from "react";

import { FieldPicker } from "./dots-frame.tsx";
import { fillOf } from "./dots.ts";
import type { queueOptions } from "./manifest.ts";
import { canDecideBy, CHOICES_AS_BUTTONS, queueFieldsOf, queueTextOf } from "./queue.ts";
import type { Queue } from "./use-queue.ts";
import { useQueue } from "./use-queue.ts";

type QueueViewProps = ViewTypeProps<typeof queueOptions>;

const LONG_TITLE = 60;
const CHOICE_KEYS = ["1", "2", "3", "4", "5", "6"] as const;

const showCurrent = (row: HTMLButtonElement | null) => {
  row?.scrollIntoView({ block: "nearest" });

  if (row?.closest("ol")?.contains(document.activeElement) === true) {
    row.focus({ preventScroll: true });
  }
};

const QueueList = ({
  lineOf,
  noun,
  queue,
  titleOf,
}: {
  lineOf: (record: DataRecord) => string;
  noun: string;
  queue: Queue;
  titleOf: (record: DataRecord) => string;
}) => {
  const { goTo, index, more, records, total } = queue;

  return (
    <aside className="hidden w-72 shrink-0 flex-col border-e md:flex">
      <div className="px-5 pt-5 pb-3">
        <p className="text-4xl font-medium tracking-tight tabular-nums">
          {total === null ? formatCount(records.length) : countLabel(total)}
        </p>
        <p className="mt-0.5 text-sm text-muted-foreground">{noun} in the queue</p>
      </div>
      <div className="min-h-0 flex-1 scroll-fade-b overflow-y-auto px-2 pb-3">
        <ol aria-label={`${noun} in the queue`}>
          {records.map((record, at) => {
            const line = lineOf(record);

            return (
              <li key={record.id}>
                <button
                  ref={at === index ? showCurrent : undefined}
                  type="button"
                  aria-current={at === index}
                  className={cn(
                    "block w-full scroll-my-2 rounded-(--control-radius) px-3 py-2 text-start text-sm transition-colors duration-90 outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
                    at === index && "bg-fill-selected hover:bg-fill-selected",
                  )}
                  onClick={() => {
                    goTo(at);
                  }}
                >
                  <span className="block truncate font-medium">{titleOf(record)}</span>
                  {line === "" ? null : (
                    <span className="block truncate text-xs text-muted-foreground">{line}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
        {more.kind === "none" ? null : (
          <div className="flex justify-center pt-3">
            <LoadMore more={more} />
          </div>
        )}
      </div>
    </aside>
  );
};

const Choices = ({
  decideBy,
  onDecide,
  queue,
  record,
}: {
  decideBy: Field;
  onDecide: (value: string) => void;
  queue: Queue;
  record: DataRecord;
}) => {
  const context = useFieldValueContext(queue.referenceLabels);
  const options = decideBy.config.options ?? [];
  const held = record.values[decideBy.id];
  const current = held !== undefined && isText(held) ? held : null;

  if (!decideBy.writable.update) {
    return (
      <p className="flex min-h-8 items-center gap-1.5 text-sm text-muted-foreground">
        <FieldValue compact field={decideBy} context={context} recordId={record.id} value={held} />
        <LockIcon className="size-3.5" aria-hidden="true" />
        {decideBy.label} can&apos;t be changed here.
      </p>
    );
  }

  return options.length > CHOICES_AS_BUTTONS ? (
    <ItemSelect
      aria-label={`Set ${decideBy.label}`}
      items={options}
      placeholder={`Set ${decideBy.label.toLowerCase()}`}
      value={current}
      onValueChange={onDecide}
    />
  ) : (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-2">
      <legend className="sr-only">Set {decideBy.label}</legend>
      <span aria-hidden="true" className="me-1 text-sm text-muted-foreground max-md:hidden">
        {decideBy.label}
      </span>
      {options.map(({ color, label, value }, at) => (
        <Button
          key={value}
          variant={value === current ? "soft" : "secondary"}
          aria-pressed={value === current}
          onClick={() => {
            onDecide(value);
          }}
        >
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ background: fillOf(color) }}
          />
          {label}
          {value === current ? <CheckIcon data-icon="inline-end" /> : null}
          <Kbd className="max-md:hidden">{at + 1}</Kbd>
        </Button>
      ))}
    </fieldset>
  );
};

const Steps = ({ queue }: { queue: Queue }) => {
  const { index, records, step, total } = queue;

  const move = (by: -1 | 1, label: string, icon: ReactNode, atEnd: boolean) => (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-disabled={atEnd}
      className={cn(atEnd && "opacity-40")}
      onClick={() => {
        step(by);
      }}
    >
      {icon}
    </Button>
  );

  return (
    <div className="flex items-center text-sm text-muted-foreground">
      <span className="me-2 tabular-nums">
        {formatCount(index + 1)} of{" "}
        {total === null ? formatCount(records.length) : countLabel(total)}
      </span>
      {move(-1, "Back", <ArrowUpIcon />, index === 0)}
      {move(1, "Next", <ArrowDownIcon />, index === records.length - 1)}
    </div>
  );
};

const QueueRecord = ({
  fields,
  object,
  queue,
  record,
  title,
}: {
  fields: readonly Field[];
  object: DataObject;
  queue: Queue;
  record: DataRecord;
  title: string;
}) => {
  const host = useHost();
  const context = useFieldValueContext(queue.referenceLabels);
  const { save } = queue;
  const isLong = (field: Field) => host.fields.type(field.type)?.multiline === true;
  const long = fields.filter((field) => isLong(field) && Boolean(record.values[field.id]));
  const short = fields.filter((field) => !isLong(field));

  return (
    <article className="mx-auto w-full max-w-3xl animate-in px-5 pt-1 pb-8 duration-160 ease-enter fade-in-0 slide-in-from-bottom-1 md:px-8">
      <h2
        className={cn(
          "font-medium tracking-tight text-balance wrap-anywhere",
          title.length > LONG_TITLE ? "text-2xl" : "text-3xl md:text-4xl",
        )}
      >
        <RecordLink object={object} recordId={record.id} className="hover:underline">
          {title}
        </RecordLink>
      </h2>
      {long.map((field) => (
        <section key={field.id} className="mt-6">
          <h3 className="text-xs text-muted-foreground">{field.label}</h3>
          <div className="mt-1 text-(length:--ui-text) leading-relaxed wrap-anywhere whitespace-pre-line">
            <FieldValue
              field={field}
              context={context}
              recordId={record.id}
              value={record.values[field.id]}
            />
          </div>
        </section>
      ))}
      <dl className="mt-7 flex flex-col gap-0.5">
        {short.map((field) => (
          <div key={field.id} className="grid grid-cols-[8.5rem_1fr] items-start gap-2.5">
            <dt
              className="flex h-8 items-center gap-1.5 truncate text-xs text-muted-foreground"
              title={field.description ?? field.label}
            >
              <Icon name={host.fields.type(field.type)?.icon} className="size-3.5 shrink-0" />
              <span className="truncate">{field.label}</span>
            </dt>
            <dd className="min-w-0">
              <FieldInput
                field={field}
                context={context}
                recordId={record.id}
                value={record.values[field.id]}
                onCommit={async (value) =>
                  await save(record.id, field, value, recordsChanged(object, 1, "updated"))
                }
              />
            </dd>
          </div>
        ))}
      </dl>
    </article>
  );
};

const OpenQueue = ({
  config,
  decideBy,
  fields,
  object,
  query,
}: Pick<QueueViewProps, "config" | "fields" | "object" | "query"> & { decideBy: Field }) => {
  const host = useHost();
  const queue = useQueue({ object, query });
  const { read, record, save, step } = queue;
  const root = useRef<HTMLDivElement>(null);
  const options = decideBy.config.options ?? [];

  const titleOf = (row: DataRecord) => recordTitle(object, fields, row.values, host.fields.format);

  const decide = (value: string) => {
    const option = options.find((candidate) => candidate.value === value);

    if (option && record) {
      step(1);

      if (value !== record.values[decideBy.id]) {
        void save(record.id, decideBy, value, `${titleOf(record)} set to ${option.label}`);
      }
    }
  };

  const keyed =
    decideBy.writable.update && options.length <= CHOICES_AS_BUTTONS
      ? options.flatMap(({ value }, at) => {
          const key = CHOICE_KEYS[at];

          return key === undefined
            ? []
            : [
                {
                  callback: () => {
                    decide(value);
                  },
                  hotkey: key,
                  options: { requireReset: true },
                },
              ];
        })
      : [];

  useKeysWithin(root, [
    {
      callback: () => {
        step(1);
      },
      hotkey: "ArrowDown",
    },
    {
      callback: () => {
        step(-1);
      },
      hotkey: "ArrowUp",
    },
    ...keyed,
  ]);

  if (read.kind !== "ready") {
    return <ReadFallback read={read} />;
  }

  const noun = object.labelPlural.toLowerCase();

  if (!record) {
    return (
      <div className="grid min-h-0 flex-1 place-items-center p-6">
        <EmptyState
          bare
          icon={<CheckIcon />}
          title="The queue is empty"
          text={`No ${noun} match this view.`}
        />
      </div>
    );
  }

  const shown = queueFieldsOf(
    config,
    fields,
    new Set([decideBy.id, ...(object.labelFieldId === null ? [] : [object.labelFieldId])]),
  );

  const sorted = fields.find(({ id }) => id === query.sorts[0]?.field);

  const lineFields = [
    ...(sorted && shown.includes(sorted) ? [sorted] : []),
    ...shown.filter((field) => field !== sorted).slice(0, 2),
  ];

  const textOf = (row: DataRecord, field: Field) =>
    queueTextOf(field, row.values[field.id], {
      format: host.fields.format,
      labels: queue.referenceLabels,
      timeZone: query.timeZone,
    });

  return (
    <div ref={root} className="flex min-h-0 flex-1">
      <QueueList
        lineOf={(row) =>
          lineFields
            .flatMap((field) => {
              const text = textOf(row, field);

              return text === "" ? [] : [text];
            })
            .join(" · ")
        }
        noun={noun}
        queue={queue}
        titleOf={titleOf}
      />
      <section aria-label="The record" className="flex min-w-0 flex-1 flex-col">
        <div className="mx-auto flex w-full max-w-3xl shrink-0 flex-col gap-3 px-5 pt-4 md:gap-5 md:px-8 md:pt-6">
          <Choices decideBy={decideBy} queue={queue} record={record} onDecide={decide} />
          <Steps queue={queue} />
        </div>
        <div key={record.id} className="min-h-0 flex-1 overflow-y-auto">
          <QueueRecord
            fields={shown}
            object={object}
            queue={queue}
            record={record}
            title={titleOf(record)}
          />
        </div>
      </section>
    </div>
  );
};

/** One record at a time, in the view's order, decided by a button per option of a select. */
export const QueueView = (props: QueueViewProps) => {
  const { config, fields, Header, object, onOptionsChange, options, Original, query } = props;
  const decideBy = fields.find((field) => field.id === options?.decideBy);

  const picker = (
    <FieldPicker
      fields={fields.filter(canDecideBy)}
      label="Decide"
      value={decideBy?.id}
      onPick={(picked) => {
        if (picked !== undefined) {
          onOptionsChange({ ...options, decideBy: picked });
        }
      }}
    />
  );

  return decideBy ? (
    <>
      <Header>{picker}</Header>
      <OpenQueue
        key={object.id}
        config={config}
        decideBy={decideBy}
        fields={fields}
        object={object}
        query={query}
      />
    </>
  ) : (
    <Original
      notice={
        <span className="flex flex-wrap items-center gap-2">
          The field this queue is decided by is gone.
          {picker}
        </span>
      }
    />
  );
};
