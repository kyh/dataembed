// Two names are one when their `nameKey`s match (case, width and invisible characters aside). The
// stored keys carry unique indexes, so concurrent writers can't both take a name (CONFLICT); import
// and sync pick free names themselves, and again when a concurrent writer took one first.
import {
  collapseDisplayText,
  hasVisibleText,
  nameKey,
} from "@repo/contract/workspace/display-name";

import { badRequest, nameTaken, uniqueViolationOf } from "./errors";

const MAX_LABEL_LENGTH = 80;

export const NAME_INDEXES = {
  dataSource: "data_source_org_name_key_idx",
  field: "attribute_object_label_idx",
  object: "object_org_name_idx",
} as const;

export const storableLabel = (label: string, what: string) => {
  const collapsed = collapseDisplayText(label);
  if (!hasVisibleText(collapsed)) {
    throw badRequest(`${what} needs at least one visible character.`);
  }
  return collapsed;
};

export const violatesIndex = (cause: unknown, index: string) =>
  uniqueViolationOf(cause)?.constraint_name === index;

/** A concurrent writer that took the name first fails `write` on the index: that is `onTaken`. */
export const withNameIndex = async <T>(
  index: (typeof NAME_INDEXES)[keyof typeof NAME_INDEXES],
  onTaken: () => Error,
  write: () => Promise<T>,
): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    throw violatesIndex(error, index) ? onTaken() : error;
  }
};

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

const cut = (text: string, max: number) => {
  let kept = "";
  for (const character of text) {
    if (kept.length + character.length > max) {
      break;
    }
    kept += character;
  }
  return kept.trimEnd();
};

export const withSuffix = (text: string, suffix: string) =>
  `${cut(text, MAX_LABEL_LENGTH - suffix.length)}${suffix}`;

/** Adds its key to `taken`; the suffix it returns is for a matching singular label. */
export const freeName = (base: string, taken: Set<string>, qualifiers: readonly string[]) => {
  const suffixes = ["", ...qualifiers.map((qualifier) => ` (${cut(qualifier, 30)})`)];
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
