import { cn } from "cn";

import type { CrmObject } from "@repo/contract/object/object-schema";

/** A small flag beside a name: what holds for an object or a field. */
export const Flag = ({
  children,
  tone = "muted",
}: {
  children: string;
  tone?: "muted" | "warn";
}) => (
  <span
    className={cn(
      "inline-flex h-5 items-center rounded-md border px-1.5 text-[11px] font-medium",
      tone === "warn"
        ? "border-amber-500/40 text-amber-700 dark:text-amber-300"
        : "text-muted-foreground",
    )}
  >
    {children}
  </span>
);

/**
 * "Hidden" when an admin hid the table, "No key" while its records can't be opened (normal for a
 * view, so not a warning), "Missing in source" while it's gone from its database.
 */
export const ObjectFlags = ({
  object,
}: {
  object: Pick<CrmObject, "isHidden" | "missing" | "primaryKey">;
}) => (
  <>
    {object.isHidden ? <Flag>Hidden</Flag> : null}
    {object.primaryKey === null ? <Flag>No key</Flag> : null}
    {object.missing ? <Flag tone="warn">Missing in source</Flag> : null}
  </>
);
