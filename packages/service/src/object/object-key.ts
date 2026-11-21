import type { KeyColumns } from "@repo/contract/object/object-schema";
import { keylessMessage, toKeyColumns } from "@repo/contract/object/object-schema";
import { and, eq, isNull } from "@repo/db";
import { crmObject } from "@repo/db/drizzle-schema";

import type { DbExecutor } from "../crm/db-executor";
import type { ObjectRow } from "../crm/dto";
import { badRequest, conflict, notFound } from "../crm/errors";
import { sameColumns } from "../crm/metadata";

export const keyText = (key: readonly string[]) => key.map((column) => `"${column}"`).join(" + ");

/**
 * Keyless → keyed, once: a record's activity and the references to it name it by its key, so
 * another key would leave them naming other records. The only writer of `primary_key` after an
 * object is made. One conditional UPDATE: of overlapping designations, one wins and the others
 * see its key. A sync designates only keyless objects it holds locked, so it is never refused.
 */
export const designateKey = async (
  executor: DbExecutor,
  object: Pick<ObjectRow, "id" | "organizationId">,
  columns: KeyColumns,
) => {
  const ofObject = and(
    eq(crmObject.organizationId, object.organizationId),
    eq(crmObject.id, object.id),
  );

  const [keyed] = await executor
    .update(crmObject)
    .set({ primaryKey: columns })
    .where(and(ofObject, isNull(crmObject.primaryKey)))
    .returning();

  if (keyed) {
    return keyed;
  }

  const [current] = await executor.select().from(crmObject).where(ofObject);

  if (!current) {
    throw notFound("No such object in this workspace.");
  }

  if (sameColumns(current.primaryKey, columns)) {
    return current;
  }

  throw conflict(
    `${current.labelPlural} already has a key, ${keyText(current.primaryKey ?? [])}, and a key can't be changed.`,
  );
};

export const requireKey = (object: Pick<ObjectRow, "labelPlural" | "primaryKey">) => {
  const key = toKeyColumns(object.primaryKey ?? []);

  if (key === null) {
    throw badRequest(keylessMessage(object));
  }

  return key;
};
