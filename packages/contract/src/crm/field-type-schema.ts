/** Column types managed objects' fields can be given; the only types DDL ever interpolates. */
export const MANAGED_DDL_TYPES = [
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
export type ManagedDdlType = (typeof MANAGED_DDL_TYPES)[number];
