import { pluralize } from "@repo/contract/text";

/** What a data source sync found, as one toast line. */
export const syncSummary = ({
  added,
  missing,
  tables,
}: {
  added: number;
  missing: number;
  tables: number;
}) =>
  added === 0 && missing === 0 && tables === 0
    ? "Already up to date"
    : `${pluralize(tables, "new table")}, ${pluralize(added, "new column")}, ${pluralize(missing, "missing column")}`;
