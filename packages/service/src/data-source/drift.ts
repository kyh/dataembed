import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import { refusalReasonOf } from "@repo/contract/error-data";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";

import { DataSourceError } from "../postgres/errors";
import { tableGoneMessage, tableName } from "../crm/capabilities";
import type { AttributeRow, ObjectRow } from "../crm/dto";
import { tableChanged } from "../crm/errors";
import { syncSoon } from "./table-sync";

interface DriftScope {
  object: ObjectRow;
}

/** Every record operation passes here, through `openScope`, before its source is opened. */
export const assertTablePresent = (scope: DriftScope) => {
  if (scope.object.drift === "missing") {
    throw tableChanged(tableGoneMessage(scope.object));
  }
};

/** The column a statement names: a missing one is refused, before its type is, and never sent. */
export const liveColumnOf = (scope: DriftScope, row: AttributeRow) => {
  if (hasLiveColumn(row)) {
    return row.columnName;
  }

  throw tableChanged(
    `${row.label} no longer exists in ${tableName(scope.object)}: it can't be filtered, sorted, grouped or written until a sync finds it again.`,
    undefined,
    row,
  );
};

const saysTableChanged = (cause: unknown) =>
  refusalReasonOf(cause) === "table-changed" ||
  (cause instanceof DataSourceError && cause.code === "schema_mismatch");

/**
 * A call refused because a table or column changed leaves a sync claimed before it answers, for
 * each of the workspace's sources not read within the mismatch window: whoever lists the objects
 * next is told it is under way (`syncing`), and reads again when it lands. So does a call that
 * answers past such a failure (a search that skips the object). Never throws: the caller is on its
 * way out with its answer, which a failed claim must not replace.
 */
export const resyncAfterRefusal = async (organizationId: string, causes: readonly unknown[]) => {
  if (!causes.some(saysTableChanged)) {
    return;
  }

  try {
    const sources = await db
      .select({
        id: dataSource.id,
        introspectedAt: dataSource.introspectedAt,
        organizationId: dataSource.organizationId,
        syncClaimedAt: dataSource.syncClaimedAt,
        syncFailedAt: dataSource.syncFailedAt,
      })
      .from(dataSource)
      .where(eq(dataSource.organizationId, organizationId));

    await Promise.all(sources.map((source) => syncSoon(source, "mismatch")));
  } catch (error) {
    console.error("[drift] the sync a table-changed refusal asks for couldn't be claimed", error);
  }
};
