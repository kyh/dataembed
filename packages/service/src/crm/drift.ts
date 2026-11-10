// Drift metadata already knows answers as drift a statement finds: table-changed, and a resync in
// case the table or column is back. Only `table-sync` writes `drift` and `dto` projects it; the
// record service asks here. Never imported by what `table-sync` imports (capabilities, views,
// metadata, dto), which would close an import cycle.
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";

import { tableGoneMessage } from "./capabilities";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { tableChanged } from "./errors";
import { resyncSoon } from "./table-sync";

interface DriftScope {
  object: ObjectRow;
  source: DataSourceRow;
}

/** Every record operation passes here, through `openScope`, before its source is opened. */
export const assertTablePresent = (scope: DriftScope) => {
  if (scope.object.drift === "missing") {
    resyncSoon(scope.source);
    throw tableChanged(tableGoneMessage(scope.object));
  }
};

/** The column a statement names: a missing one is refused, before its type is, and never sent. */
export const liveColumnOf = (scope: DriftScope, row: AttributeRow) => {
  if (hasLiveColumn(row)) {
    return row.columnName;
  }
  resyncSoon(scope.source);
  const { sourceSchema, sourceTable } = scope.object;
  throw tableChanged(
    `${row.label} no longer exists in ${sourceSchema}.${sourceTable}: it can't be filtered, sorted, grouped or written until a sync finds it again.`,
    undefined,
    row,
  );
};
