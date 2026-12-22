import type { DataObject } from "@repo/contract/object/object-schema";

import { Flag } from "#/components/settings/flag.tsx";

/**
 * "Hidden" when an admin hid the table, "No key" while its records can't be opened (normal for a
 * view, so not a warning), "Missing in source" while it's gone from its database.
 */
export const ObjectFlags = ({
  object,
}: {
  object: Pick<DataObject, "hidden" | "missing" | "keyColumns">;
}) => (
  <>
    {object.hidden ? <Flag>Hidden</Flag> : null}
    {object.keyColumns === null ? <Flag>No key</Flag> : null}
    {object.missing ? <Flag tone="warn">Missing in source</Flag> : null}
  </>
);
