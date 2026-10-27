/**
 * Compact JSON for models: records keyed by attribute slug with long text cut, plus the label
 * and app path of each record. Empty values are left out (describe_workspace lists every
 * attribute), so a row costs tokens only for what it holds.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ReferenceLabels, WriteWarning } from "@repo/contract/record/record-schema";

import type { ObjectIndex } from "./object-index";

/** Text values are cut to this many characters in lists... */
export const LIST_TEXT_LIMIT = 300;
/** ...and to this many when one record is read. */
export const RECORD_TEXT_LIMIT = 2000;
/** Arrays (multi-selects, tags, result lists) keep at most this many items... */
const ARRAY_ITEM_LIMIT = 25;
/** ...objects this many keys... */
const OBJECT_KEY_LIMIT = 50;
/** ...and nesting deeper than this becomes cut JSON text. */
const NESTING_LIMIT = 4;

const isText = (value: JsonValue): value is string => typeof value === "string";

const isJsonObject = (value: JsonValue): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const truncateText = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

/**
 * A value bounded for a model: strings cut to `limit` characters, arrays and objects shortened
 * (with a note of what was left out), deep nesting flattened to cut JSON text.
 */
export const compactValue = (value: JsonValue, limit: number, depth = 0): JsonValue => {
  if (isText(value)) {
    return truncateText(value, limit);
  }
  if (depth >= NESTING_LIMIT && (Array.isArray(value) || isJsonObject(value))) {
    return truncateText(JSON.stringify(value), limit);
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

const isEmpty = (value: JsonValue | undefined) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

/** The record page in the app, or null for rows that can't be opened (keyless tables). */
export const recordPath = (object: Pick<CrmObject, "primaryKey" | "slug">, recordId: string) =>
  object.primaryKey === null ? null : `/objects/${object.slug}/${encodeURIComponent(recordId)}`;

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

export interface CompactRecordOptions {
  /** Restrict values to these attributes (default: every visible one). */
  attributes?: readonly Attribute[];
  referenceLabels: ReferenceLabels;
  textLimit: number;
}

/**
 * One record for a model: `{ id, label, path, values, cells? }`. `values` holds non-empty values
 * by slug (references as `{ id, label }`); `cells` reports AI/plugin cells that are queued,
 * running or failed, which have no value yet.
 */
export const compactRecord = (
  index: ObjectIndex,
  record: RecordRow,
  options: CompactRecordOptions,
): JsonObject => {
  const visible = options.attributes ?? index.attributes.filter((attribute) => !attribute.isHidden);
  const values: JsonObject = {};
  const cells: JsonObject = {};
  for (const attribute of visible) {
    const value = record.values[attribute.id];
    if (value !== undefined && !isEmpty(value)) {
      values[attribute.slug] =
        attribute.type === "record_reference"
          ? referenceValue(attribute, value, options.referenceLabels)
          : compactValue(value, options.textLimit);
    }
    const cell = record.cells[attribute.id];
    if (cell && cell.status !== "done" && cell.status !== "idle") {
      cells[attribute.slug] =
        cell.status === "failed" && cell.error ? `failed: ${cell.error}` : cell.status;
    }
  }
  const label = index.labelAttribute ? record.values[index.labelAttribute.id] : null;
  const compact: JsonObject = {
    id: record.id,
    label: isEmpty(label) || label === undefined ? null : String(label),
    path: recordPath(index.object, record.id),
    values,
  };
  if (Object.keys(cells).length > 0) {
    compact.cells = cells;
  }
  return compact;
};

/** Said of a record a write saved but couldn't read back, so a model doesn't write it again. */
export const NOT_READ_BACK_NOTE =
  "Saved, but it couldn't be read back just now. Don't repeat this write: read the record with get_record.";

/**
 * The record a write returned, for a model. A caller without `records:read` gets only its id (the
 * write reads nothing for it). A record without values is one the write saved but couldn't read
 * back (the read failed or took too long: `writtenRecords`): its id and path with a note, never
 * what looks like an empty record a model might create again.
 */
export const compactWritten = (
  index: ObjectIndex,
  record: RecordRow,
  { canRead }: { canRead: boolean },
): JsonObject => {
  if (!canRead) {
    return { id: record.id };
  }
  if (Object.keys(record.values).length === 0) {
    return { id: record.id, note: NOT_READ_BACK_NOTE, path: recordPath(index.object, record.id) };
  }
  return compactRecord(index, record, { referenceLabels: {}, textLimit: LIST_TEXT_LIMIT });
};

/**
 * A write's warning for a model (`{ warning }`, or nothing without one): the write was saved, so
 * retrying it would apply it twice. `RECORDING_DELAYED`: its activity and the field values
 * `attributeIds` name are still being recorded (the result doesn't show them yet).
 * `VALUES_NOT_KEPT`: those field values weren't kept (the record was deleted at the same time).
 */
export const compactWarning = (warning: WriteWarning | undefined): { warning?: JsonObject } =>
  warning
    ? {
        warning: {
          attributeIds: warning.attributeIds,
          code: warning.code,
          message: warning.message,
        },
      }
    : {};
