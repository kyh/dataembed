import { MAX_LABEL_LENGTH } from "@repo/contract/object/object-schema";
import { cutText } from "@repo/contract/text";
import {
  collapseDisplayText,
  hasVisibleText,
  nameKey,
} from "@repo/contract/workspace/display-name";
import type { NAME_INDEXES } from "@repo/db/drizzle-schema";

import { badRequest, nameTaken, uniqueViolationOf } from "./errors.ts";

export const storableLabel = (label: string, what: string) => {
  const collapsed = collapseDisplayText(label);

  if (!hasVisibleText(collapsed)) {
    throw badRequest(`${what} needs at least one visible character.`);
  }

  return collapsed;
};

export const violatesIndex = (cause: unknown, index: string) =>
  uniqueViolationOf(cause)?.constraint_name === index;

/** `write`, with the refusal each unique index it fails on stands for, by the index's name. */
export const refusingOnIndexes = async <T>(
  refusals: Readonly<Record<string, () => Error>>,
  write: () => Promise<T>,
) => {
  try {
    return await write();
  } catch (error) {
    const index = uniqueViolationOf(error)?.constraint_name;
    const refusal = index === undefined ? undefined : refusals[index];

    throw refusal ? refusal() : error;
  }
};

/** A concurrent writer that took the name first fails `write` on the index: that is `onTaken`. */
export const withNameIndex = async <T>(
  index: (typeof NAME_INDEXES)[keyof typeof NAME_INDEXES],
  onTaken: () => Error,
  write: () => Promise<T>,
) => await refusingOnIndexes({ [index]: onTaken }, write);

export const fieldLabelTaken = (objectLabel: string, label: string) =>
  nameTaken(
    `${objectLabel} already has a field called "${label}" (field names can't repeat, whatever their case). Pick another name.`,
  );

export const objectNameTaken = (name: string) =>
  nameTaken(
    `This workspace already has an object called "${name}" (object names can't repeat, whatever their case). Pick another name.`,
  );

export const dataSourceNameTaken = (name: string) =>
  nameTaken(
    `A data source named "${name}" already exists (data source names can't repeat, whatever their case). Pick another name.`,
  );

interface Naming<T> {
  describe?: (row: T) => string;
  name: (row: T) => string;
  noun: string;
}

/** The row `ref` names: by id, else the one of that name; several of it are BAD_REQUEST listing them. */
export const pickByIdOrName = <T extends { id: string }>(
  rows: readonly T[],
  ref: string,
  { describe = (row) => row.id, name, noun }: Naming<T>,
) => {
  const byId = rows.find((row) => row.id === ref);

  if (byId) {
    return byId;
  }

  const key = nameKey(ref);
  const named = rows.filter((row) => nameKey(name(row)) === key);

  if (named.length > 1) {
    throw badRequest(
      `${named.length} ${noun} are named "${ref}": name it by id (${named.map(describe).join("; ")}).`,
    );
  }

  return named[0] ?? null;
};

export const withSuffix = (text: string, suffix: string) =>
  `${cutText(text, MAX_LABEL_LENGTH - suffix.length)}${suffix}`;

/** Adds its key to `taken`; the suffix it returns is for a matching singular label. */
export const freeName = (base: string, taken: Set<string>, qualifiers: readonly string[]) => {
  const suffixes = ["", ...qualifiers.map((qualifier) => ` (${cutText(qualifier, 30)})`)];
  const last = suffixes.at(-1) ?? "";
  let found = suffixes.find((suffix) => !taken.has(nameKey(withSuffix(base, suffix))));

  for (let number = 2; found === undefined; number += 1) {
    const suffix = `${last} ${number}`;

    if (!taken.has(nameKey(withSuffix(base, suffix)))) {
      found = suffix;
    }
  }

  const name = withSuffix(base, found);
  taken.add(nameKey(name));

  return { name, suffix: found };
};
