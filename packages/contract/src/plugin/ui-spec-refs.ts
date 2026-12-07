import { z } from "zod";

import { currencyCodeSchema } from "../field/field-schema.ts";

export const bindingKeySchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]{0,39}$/u, "Expected camelCase, at most 40 characters")
  .describe("A binding of the spec's data, by its key (openDeals)");

export const dataRefSchema = z
  .strictObject({
    $data: bindingKeySchema,
    path: z
      .string()
      .max(200)
      .regex(/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/u, "Expected dot-separated keys")
      .optional()
      .describe('Where in its answer, dot-separated: "total.count", "records.0.id", "rows.0.revenue"'),
  })
  .describe(
    "A binding's answer, or the value at path in it: one text, number or yes/no, — where it holds none; a list or object there says to point path at one value. A rows binding (sql.query, records.aggregate) answers rows by column name: rows.0.<column>",
  );

export type DataRef = z.infer<typeof dataRefSchema>;

export const textSchema = z
  .union([z.string().max(500), dataRefSchema])
  .describe("Literal text, or a $data ref to show a bound value");

export const numberSchema = z
  .union([z.number(), dataRefSchema])
  .describe("A literal number, or a $data ref to one");

export const VALUE_FORMATS = ["number", "compact", "currency", "currencyCompact", "percent"] as const;

export const valueFormatSchema = z
  .enum(VALUE_FORMATS)
  .describe(
    "How numbers read: number (1,234.5), compact (1.2K), currency ($1,234), currencyCompact ($1.2M), percent (0.25 reads 25%); default as the field shows it, else number",
  );

export type ValueFormat = z.infer<typeof valueFormatSchema>;

export const formatPartsShape = {
  currency: currencyCodeSchema.optional().describe("For a currency format; default USD"),
  format: valueFormatSchema.optional(),
};

/** What Intl.NumberFormat takes for a format. */
export const numberFormatOptionsOf = (format: ValueFormat, currency: string) => {
  switch (format) {
    case "number": {
      return { maximumFractionDigits: 2 } satisfies Intl.NumberFormatOptions;
    }

    case "compact": {
      return { maximumFractionDigits: 1, notation: "compact" } satisfies Intl.NumberFormatOptions;
    }

    case "currency": {
      return {
        currency,
        maximumFractionDigits: 0,
        style: "currency",
      } satisfies Intl.NumberFormatOptions;
    }

    case "currencyCompact": {
      return {
        currency,
        maximumFractionDigits: 1,
        notation: "compact",
        style: "currency",
      } satisfies Intl.NumberFormatOptions;
    }

    case "percent": {
      return { maximumFractionDigits: 1, style: "percent" } satisfies Intl.NumberFormatOptions;
    }

    default: {
      return format satisfies never;
    }
  }
};

/** The short form of a format, for an axis tick. */
export const compactFormatOf = (format: ValueFormat) => {
  switch (format) {
    case "currency":
    case "currencyCompact": {
      return "currencyCompact" satisfies ValueFormat;
    }

    case "percent": {
      return "percent" satisfies ValueFormat;
    }

    case "number":
    case "compact": {
      return "compact" satisfies ValueFormat;
    }

    default: {
      return format satisfies never;
    }
  }
};

export const columnSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .describe("A column of the binding's rows, by name: a SQL column, or a records.aggregate group's field or measure (count, sum_amount)");

export const seriesSchema = z
  .strictObject({
    column: columnSchema.describe("The column it plots"),
    label: z.string().trim().min(1).max(60).optional().describe("Default the column's name"),
  })
  .describe("One series: a column of numbers");

export type SeriesRef = z.infer<typeof seriesSchema>;

/** At most this many rows reach a chart: more can't be read on one. */
export const MAX_CHART_ROWS = 1000;
