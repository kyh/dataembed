import type { Field, SelectOptionColor } from "@repo/contract/field/field-schema";
import { isVisibleField } from "@repo/contract/field/field-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";
import { isNumericText } from "@repo/contract/value/value-text";
import { colorAt } from "@repo/ui/lib/chart-kit";
import { OPTION_FILLS } from "@repo/ui/lib/option-fills";
import { z } from "zod";

import { DOT_COLOR_TYPES } from "./manifest.ts";

const NO_OPTION = "";

export const canColor = (field: Field) =>
  DOT_COLOR_TYPES.includes(field.type) && isVisibleField(field);

const NO_FILL = "color-mix(in oklab, var(--muted-foreground) 35%, var(--background))";
const GRAY = "color-mix(in oklab, var(--muted-foreground) 60%, var(--background))";

export const fillOf = (color: SelectOptionColor) => (color === "gray" ? GRAY : OPTION_FILLS[color]);

/** The select the view names, else the first a person sees; null for an object without one. */
export const colorFieldOf = (fields: readonly Field[], colorBy: string | undefined) =>
  fields.find((field) => field.id === colorBy) ?? fields.find(canColor) ?? null;

const numberSchema = z.union([
  z.number(),
  z.string().trim().refine(isNumericText).transform(Number),
]);

/** A number field's value as a number, from the text a decimal arrives as too; null for no number. */
export const numberOf = (value: JsonValue | undefined) =>
  numberSchema.safeParse(value).data ?? null;

/** How a record's dot is colored, and the legend entry it counts toward. */
export const paintOf = (field: Field | null) => {
  const options = new Map((field?.config.options ?? []).map((option) => [option.value, option]));

  const plain = field === null ? colorAt(0) : NO_FILL;

  return (record: DataRecord) => {
    const value = field === null ? undefined : record.values[field.id];
    const option = value !== undefined && isText(value) ? options.get(value) : undefined;

    return {
      fill: option === undefined ? plain : fillOf(option.color),
      group: option?.value ?? NO_OPTION,
    };
  };
};

/** The field's options the dots hold, in its order, each with how many; the dots without one last. */
export const legendOf = (field: Field | null, dots: readonly { group: string }[]) => {
  const counts = new Map<string, number>();

  for (const { group } of dots) {
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }

  const entries = [
    ...(field?.config.options ?? []).map(({ color, label, value }) => ({
      fill: fillOf(color),
      group: value,
      label,
    })),
    { fill: NO_FILL, group: NO_OPTION, label: `No ${field?.label.toLowerCase() ?? "value"}` },
  ];

  return entries.flatMap((entry) => {
    const count = counts.get(entry.group);

    return field === null || count === undefined ? [] : [{ ...entry, count }];
  });
};
