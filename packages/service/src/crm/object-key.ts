// An object's key is `object.primary_key` alone (an attribute's `isPrimaryKey` is derived from it):
// this module is its one transition and the one refusal for using a key an object doesn't have.
import type { KeyColumns } from "@repo/contract/object/object-schema";
import { toKeyColumns } from "@repo/contract/object/object-schema";
import { and, eq, isNull } from "@repo/db";
import { crmObject } from "@repo/db/drizzle-schema";

import type { DbExecutor } from "./db-executor";
import type { ObjectRow } from "./dto";
import { badRequest, conflict, notFound } from "./errors";
import { sameColumns } from "./metadata";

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
): Promise<ObjectRow> => {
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

/** How every refusal of a keyless object is worded: its writes' `no_key` and `requireKey`. */
export const keylessMessage = (object: Pick<ObjectRow, "labelPlural">) =>
  `${object.labelPlural} has no key, so its records can be listed but not opened or changed until an owner or admin sets one.`;

export const requireKey = (object: Pick<ObjectRow, "labelPlural" | "primaryKey">): KeyColumns => {
  const key = toKeyColumns(object.primaryKey ?? []);
  if (key === null) {
    throw badRequest(keylessMessage(object));
  }
  return key;
};
