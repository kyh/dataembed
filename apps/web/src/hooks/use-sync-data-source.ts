import { pluralize } from "@repo/contract/text";
import { toast } from "@repo/ui/lib/toast";
import { useMutation } from "@tanstack/react-query";

import { orpc } from "#/orpc/client.ts";

const summaryOf = ({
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

/** Reads a data source's tables again, and says what it found. */
export const useSyncDataSource = () =>
  useMutation(
    orpc.dataSources.sync.mutationOptions({
      onSuccess: (found) => {
        toast.success(summaryOf(found));
      },
    }),
  );
