import type { Field } from "@repo/contract/field/field-schema";
import { isVisibleField } from "@repo/contract/field/field-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { referenceIdOf, referenceLabelOf } from "@repo/contract/record/record-schema";
import { dayOf } from "@repo/contract/value/value-day";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type { ViewCommonConfig } from "@repo/contract/view/view-schema";

import { QUEUE_DECIDE_TYPES } from "./manifest.ts";

/** More options than this are a menu: no row of buttons, nor number keys, holds them. */
export const CHOICES_AS_BUTTONS = 6;

/** Where the person is in the queue: on a record, and where it stood, should it leave. */
export interface QueuePlace {
  id: string;
  index: number;
}

interface QueueRecord {
  id: string;
}

export const canDecideBy = (field: Field) =>
  QUEUE_DECIDE_TYPES.includes(field.type) && isVisibleField(field);

/** The index of the record to show: the one picked, or what took its place once it left; -1 for none. */
export const queueIndexOf = (records: readonly QueueRecord[], place: QueuePlace | null) => {
  if (place === null) {
    return records.length === 0 ? -1 : 0;
  }

  const found = records.findIndex(({ id }) => id === place.id);

  return found === -1 ? Math.min(place.index, records.length - 1) : found;
};

/** The place `by` records on from `index`, stopping at either end. */
export const queueStep = (records: readonly QueueRecord[], index: number, by: -1 | 1) => {
  const next = Math.max(0, Math.min(records.length - 1, index + by));
  const record = records[next];

  return record === undefined ? null : ({ id: record.id, index: next } satisfies QueuePlace);
};

/**
 * What a record shows beside its name: the view's columns in their order, then the fields it
 * doesn't mention; never a hidden one, its key, its name, or what it's decided by.
 */
export const queueFieldsOf = (
  { columns }: Pick<ViewCommonConfig, "columns">,
  fields: readonly Field[],
  shownElsewhere: ReadonlySet<string>,
) => {
  const at = new Map(columns.map(({ field }, index) => [field, index]));
  const hidden = new Set(columns.flatMap((column) => (column.hidden ? [column.field] : [])));

  return fields
    .filter(
      (field) =>
        isVisibleField(field) &&
        !field.isPrimaryKey &&
        !hidden.has(field.id) &&
        !shownElsewhere.has(field.id),
    )
    .toSorted((a, b) => (at.get(a.id) ?? columns.length) - (at.get(b.id) ?? columns.length));
};

const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

/** A value as the list's one short line has room for: a date without its time, a reference by name. */
export const queueTextOf = (
  field: Field,
  value: JsonValue | undefined,
  {
    format,
    labels,
    timeZone,
  }: {
    format: (field: Field, value: JsonValue | undefined) => string;
    labels: ReferenceLabels;
    timeZone: string;
  },
) => {
  const target = field.config.reference?.targetObjectId;

  if (target !== undefined) {
    const id = referenceIdOf(value);

    return id === null ? "" : referenceLabelOf(labels, target, id);
  }

  const day = field.filterVariant === "date" ? dayOf(value, timeZone) : null;

  return day === null ? format(field, value) : DAY.format(new Date(day));
};
