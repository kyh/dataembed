import type { IntrospectedTable } from "@repo/contract/data-source/data-source-schema";
import { z } from "zod";

import { queryError } from "./errors.ts";

/** `pg_class.relkind`, for each kind of relation read here. */
export const relkindSchema = z.enum(["f", "m", "p", "r", "v"]);

export const RELATION_KINDS = {
  f: "foreign_table",
  m: "materialized_view",
  p: "partitioned_table",
  r: "table",
  v: "view",
} as const satisfies Record<z.infer<typeof relkindSchema>, IntrospectedTable["kind"]>;

export const hasBit = (mask: number, bit: number) => Math.floor(mask / bit) % 2 === 1;

/** A query's rows as one JSON text, which `parseRows` reads: a statement can hold several. */
export const jsonArray = (inner: string) =>
  `(SELECT coalesce(json_agg(r), '[]')::text FROM (${inner}) AS r)`;

export const parseRows = <T>(text: string | null | undefined, schema: z.ZodType<T>) => {
  if (text === undefined || text === null) {
    throw queryError("Introspection returned no result.");
  }

  const parsed = z.array(schema).safeParse(JSON.parse(text));

  if (!parsed.success) {
    throw queryError("Introspection returned an unexpected shape.", parsed.error);
  }

  return parsed.data;
};
