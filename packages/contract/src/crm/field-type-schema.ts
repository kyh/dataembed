/** Column types a field's new column can be given; the only types DDL ever interpolates. */
export const DDL_COLUMN_TYPES = [
  "text",
  "numeric",
  "boolean",
  "date",
  "timestamptz",
  "smallint",
  "jsonb",
  "text[]",
  "uuid",
] as const;
export type DdlColumnType = (typeof DDL_COLUMN_TYPES)[number];
