/**
 * Compact JSON for models: records keyed by attribute slug, plus the label and the app link of
 * each record. In lists and write results long text (and long lists) is cut, and every value
 * cut is named with its full length (`truncated`), so a model never takes a cut value for the
 * whole one; one record read is told in full. Empty values are left out (`workspace_describe`
 * lists every attribute), so a row costs tokens only for what it holds.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { isJsonObject, isText } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  ReferenceLabels,
  WriteWarning,
  WrittenRecord,
} from "@repo/contract/record/record-schema";
import { recordHref } from "@repo/contract/record/record-schema";
import { truncate } from "@repo/contract/text";

import type { ObjectIndex } from "./object-index";

/** Text values are cut to this many characters in lists and write results. */
export const LIST_TEXT_LIMIT = 300;
/**
 * A read whose JSON is longer than this (about 17k tokens, under the 25k a client like Claude
 * Code takes by default) is refused with a request to narrow it, rather than cut.
 */
export const MAX_READ_RESULT_CHARS = 60_000;
/** Arrays (multi-selects, tags, result lists) keep at most this many items... */
const ARRAY_ITEM_LIMIT = 25;
/** ...objects this many keys... */
const OBJECT_KEY_LIMIT = 50;
/** ...and nesting deeper than this becomes cut JSON text. */
const NESTING_LIMIT = 4;

/**
 * A value bounded for a model: strings cut to `limit` characters, arrays and objects shortened
 * (with a note of what was left out), deep nesting flattened to cut JSON text.
 */
export const compactValue = (value: JsonValue, limit: number, depth = 0): JsonValue => {
  if (isText(value)) {
    return truncate(value, limit);
  }
  if (depth >= NESTING_LIMIT && (Array.isArray(value) || isJsonObject(value))) {
    return truncate(JSON.stringify(value), limit);
  }
  if (Array.isArray(value)) {
    const kept = value
      .slice(0, ARRAY_ITEM_LIMIT)
      .map((item) => compactValue(item, limit, depth + 1));
    return value.length > ARRAY_ITEM_LIMIT
      ? [...kept, `… ${value.length - ARRAY_ITEM_LIMIT} more`]
      : kept;
  }
  if (isJsonObject(value)) {
    const entries = Object.entries(value);
    const kept: JsonObject = Object.fromEntries(
      entries
        .slice(0, OBJECT_KEY_LIMIT)
        .map(([key, item]) => [key, compactValue(item, limit, depth + 1)]),
    );
    if (entries.length > OBJECT_KEY_LIMIT) {
      kept["…"] = `${entries.length - OBJECT_KEY_LIMIT} more keys`;
    }
    return kept;
  }
  return value;
};

/** A value's length as a model reads it: its text's, or its JSON's. */
const lengthOf = (value: JsonValue) =>
  isText(value) ? value.length : (JSON.stringify(value)?.length ?? 0);

/**
 * A value bounded for a list (`compactValue`), with its full length (`lengthOf`) when that cut
 * it, or null when it came through whole.
 */
export const shortenedValue = (value: JsonValue, limit: number) => {
  const shortened = compactValue(value, limit);
  const whole = JSON.stringify(shortened) === JSON.stringify(value);
  return { cutFrom: whole ? null : lengthOf(value), value: shortened };
};

const isEmpty = (value: JsonValue | undefined) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

/** A record's label: its label attribute's value as text, or null when it has none. */
export const recordLabel = (labelAttributeId: string | null, record: Pick<RecordRow, "values">) => {
  const value = labelAttributeId === null ? undefined : record.values[labelAttributeId];
  return isEmpty(value) ? null : String(value);
};

/** Where a model's record links point: the app's origin, and the workspace's slug. */
export interface RecordLinks {
  origin: string;
  workspace: string;
}

/**
 * The record's page in the app, as an absolute link (`<origin>/<workspace>/objects/…`), or null
 * for rows that can't be opened (keyless tables).
 */
export const recordUrl = (
  links: RecordLinks,
  object: Pick<CrmObject, "primaryKey" | "slug">,
  recordId: string,
) =>
  object.primaryKey === null
    ? null
    : `${links.origin}${recordHref(links.workspace, object.slug, recordId)}`;

/** A reference value with the target record's label: `{ id, label }`. */
const referenceValue = (
  attribute: Attribute,
  value: JsonValue,
  labels: ReferenceLabels,
): JsonValue => {
  const targetObjectId = attribute.config.reference?.targetObjectId;
  const id = Array.isArray(value) ? JSON.stringify(value) : String(value);
  const label = targetObjectId ? labels[targetObjectId]?.[id] : undefined;
  return label ? { id, label } : id;
};

interface CompactRecordOptions {
  /** Restrict values to these attributes (default: every visible one). */
  attributes?: readonly Attribute[];
  /** Where record links point. */
  links: RecordLinks;
  referenceLabels: ReferenceLabels;
  /** Text longer than this is cut (`shortenedValue`); null tells every value whole. */
  textLimit: number | null;
}

/**
 * One record for a model: `{ id, label, url, values, truncated?, cells? }`. `values` holds
 * non-empty values by slug (references as `{ id, label }`); `truncated` names the values cut to
 * `textLimit`, each with its full length; `cells` reports AI/plugin cells that are queued,
 * running or failed, which have no value yet.
 */
export const compactRecord = (
  index: ObjectIndex,
  record: RecordRow,
  options: CompactRecordOptions,
): JsonObject => {
  const visible = options.attributes ?? index.attributes.filter((attribute) => !attribute.isHidden);
  const values: JsonObject = {};
  const truncated: JsonObject = {};
  const cells: JsonObject = {};
  for (const attribute of visible) {
    const value = record.values[attribute.id];
    if (value !== undefined && !isEmpty(value)) {
      if (attribute.type === "record_reference") {
        values[attribute.slug] = referenceValue(attribute, value, options.referenceLabels);
      } else if (options.textLimit === null) {
        values[attribute.slug] = value;
      } else {
        const shortened = shortenedValue(value, options.textLimit);
        values[attribute.slug] = shortened.value;
        if (shortened.cutFrom !== null) {
          truncated[attribute.slug] = shortened.cutFrom;
        }
      }
    }
    const cell = record.cells[attribute.id];
    if (cell && cell.status !== "done" && cell.status !== "idle") {
      cells[attribute.slug] =
        cell.status === "failed" && cell.error ? `failed: ${cell.error}` : cell.status;
    }
  }
  const compact: JsonObject = {
    id: record.id,
    label: recordLabel(index.labelAttribute?.id ?? null, record),
    url: recordUrl(options.links, index.object, record.id),
    values,
  };
  if (Object.keys(truncated).length > 0) {
    compact.truncated = truncated;
  }
  if (Object.keys(cells).length > 0) {
    compact.cells = cells;
  }
  return compact;
};

/** Said of a record a write saved but couldn't read back, so a model doesn't write it again. */
export const NOT_READ_BACK_NOTE =
  "Saved, but it couldn't be read back just now. Don't repeat this write: read the record with records_get.";

/**
 * The record a write returned, for a model. A caller without `records:read` gets only its id (the
 * write reads nothing for it). One the write saved but couldn't read back (`readBack: false`: the
 * read failed or took too long) is its id and link with a note, never what looks like an empty
 * record a model might create again.
 */
export const compactWritten = (
  index: ObjectIndex,
  record: WrittenRecord,
  { canRead, links }: { canRead: boolean; links: RecordLinks },
): JsonObject => {
  if (!canRead) {
    return { id: record.id };
  }
  if (!record.readBack) {
    return {
      id: record.id,
      note: NOT_READ_BACK_NOTE,
      url: recordUrl(links, index.object, record.id),
    };
  }
  return compactRecord(index, record, { links, referenceLabels: {}, textLimit: LIST_TEXT_LIMIT });
};

/**
 * A write's warning for a model (`{ warning }`, or nothing without one), its fields named by
 * slug: the write was saved, so retrying it would apply it twice. `RECORDING_DELAYED`: its
 * activity and those field values are still being recorded (the result doesn't show them yet).
 * `VALUES_NOT_KEPT`: those field values weren't kept (the record was deleted at the same time).
 */
export const compactWarning = (index: ObjectIndex, warning: WriteWarning | undefined) => {
  const compact: JsonObject = {};
  if (warning) {
    compact.warning = {
      attributes: warning.attributeIds.map((id) => index.slugs.get(id) ?? id),
      code: warning.code,
      message: warning.message,
    };
  }
  return compact;
};
