/**
 * Names people must tell apart: an object's name (its plural label: the sidebar, pickers and the
 * copilot list objects by it) and a data source's name are unique in their workspace, and a
 * field's label in its object. Two names are one when they compare equal as `nameKey` does (case,
 * width and characters nobody sees aside: "Notes", "NOTES" and "Notes" with a zero-width joiner
 * are one), and a reference by name finds a thing by that key too (`metadata.ts`). The stored
 * keys (`object.name_key`, `data_source.name_key`, `attribute.label_key`) carry unique indexes,
 * so concurrent writers can't both take a name; a create or rename that would is CONFLICT, saying
 * which name is taken. Labels are stored on one line (`collapseDisplayText`), with at least one
 * visible character. Import and sync pick free names themselves (`freeName`), and pick again
 * when a concurrent writer took one first (`import.ts`).
 */
import {
  collapseDisplayText,
  hasVisibleText,
  nameKey,
} from "@repo/contract/workspace/display-name";
import postgres from "postgres";

import { badRequest, conflict } from "./errors";

/** The longest label (as the contract's inputs allow). */
const MAX_LABEL_LENGTH = 80;

/** The unique index on each kind of name's key. */
export const NAME_INDEXES = {
  dataSource: "data_source_org_name_key_idx",
  field: "attribute_object_label_idx",
  object: "object_org_name_idx",
} as const;

/** A label as stored: on one line, with something visible (BAD_REQUEST otherwise). */
export const storableLabel = (label: string, what: string) => {
  const collapsed = collapseDisplayText(label);
  if (!hasVisibleText(collapsed)) {
    throw badRequest(`${what} needs at least one visible character.`);
  }
  return collapsed;
};

/** Whether a failure is a unique violation of `index` (looked for in what it wraps, too). */
export const violatesIndex = (cause: unknown, index: string): boolean => {
  for (let current = cause, depth = 0; current instanceof Error && depth < 10; depth += 1) {
    if (current instanceof postgres.PostgresError) {
      return current.code === "23505" && current.constraint_name === index;
    }
    current = current.cause === current ? undefined : current.cause;
  }
  return false;
};

/** The CONFLICT for a field label another field of the object has. */
export const fieldLabelTaken = (objectLabel: string, label: string) =>
  conflict(
    `${objectLabel} already has a field called "${label}" (field names can't repeat, whatever their case). Pick another name.`,
  );

/** The CONFLICT for an object name another object of the workspace has. */
export const objectNameTaken = (name: string) =>
  conflict(
    `This workspace already has an object called "${name}" (object names can't repeat, whatever their case). Pick another name.`,
  );

/** The CONFLICT for a data source name another source of the workspace has. */
export const dataSourceNameTaken = (name: string) =>
  conflict(
    `A data source named "${name}" already exists (data source names can't repeat, whatever their case). Pick another name.`,
  );

/** `text` cut to at most `max` code units, between characters, without trailing spaces. */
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

/** `text`, cut to leave room for `suffix`, then `suffix`: a label of at most 80 code units. */
export const withSuffix = (text: string, suffix: string) =>
  `${cut(text, MAX_LABEL_LENGTH - suffix.length)}${suffix}`;

/**
 * A name for something imported that no name in `taken` (keys, see `nameKey`) already is:
 * `base`, else `base (<qualifier>)` for the first qualifier that frees it (a schema, a source, a
 * column), else that numbered (`base (<qualifier>) 2`, …), cut to fit a label. Returns it and the
 * suffix it added (for a matching singular label), and adds its key to `taken`.
 */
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
