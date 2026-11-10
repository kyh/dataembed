// Compact JSON for models. Every cut value is named with its full length (`truncated`), so a model
// never takes a cut value for the whole one; empty values are left out to save tokens.
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { isJsonObject, isText } from "@repo/contract/crm/value-schema";
import { valueText } from "@repo/contract/crm/value-text";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { referenceIdOf } from "@repo/contract/record/record-schema";
import { truncate } from "@repo/contract/text";
import { recordHref } from "@repo/contract/workspace/workspace-paths";

import type { ObjectIndex } from "./object-index";

export const LIST_TEXT_LIMIT = 300;
/** About 17k tokens: under the 25k a client like Claude Code takes by default. */
export const MAX_READ_RESULT_CHARS = 60_000;
const ARRAY_ITEM_LIMIT = 25;
const OBJECT_KEY_LIMIT = 50;
const NESTING_LIMIT = 4;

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

const lengthOf = (value: JsonValue) =>
  isText(value) ? value.length : (JSON.stringify(value)?.length ?? 0);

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

/** Any field can be the label: a list or JSON one reads as the grid shows it. */
export const recordLabel = (labelAttributeId: string | null, record: Pick<RecordRow, "values">) =>
  labelAttributeId === null ? null : valueText(record.values[labelAttributeId]) || null;

export interface RecordLinks {
  origin: string;
  workspace: string;
}

/** Null for rows that can't be opened (keyless tables). */
export const recordUrl = (
  links: RecordLinks,
  object: Pick<CrmObject, "primaryKey" | "slug">,
  recordId: string,
) =>
  object.primaryKey === null
    ? null
    : `${links.origin}${recordHref(links.workspace, object.slug, recordId)}`;

export const referenceValue = (
  attribute: Attribute,
  value: JsonValue,
  labels: ReferenceLabels,
): JsonValue => {
  const targetObjectId = attribute.config.reference?.targetObjectId;
  const id = referenceIdOf(value);
  if (id === null) {
    return value;
  }
  const label = targetObjectId ? labels[targetObjectId]?.[id] : undefined;
  return label ? { id, label } : id;
};

interface CompactRecordOptions {
  attributes?: readonly Attribute[];
  links: RecordLinks;
  referenceLabels: ReferenceLabels;
  /** Text longer than this is cut (`shortenedValue`); null tells every value whole. */
  textLimit: number | null;
}

export const compactRecord = (
  index: ObjectIndex,
  record: RecordRow,
  options: CompactRecordOptions,
): JsonObject => {
  const visible = options.attributes ?? index.attributes.filter((attribute) => !attribute.isHidden);
  const values: JsonObject = {};
  const truncated: JsonObject = {};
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
  return compact;
};

export const compactWritten = (
  index: ObjectIndex,
  record: RecordRow,
  links: RecordLinks,
): JsonObject =>
  compactRecord(index, record, { links, referenceLabels: {}, textLimit: LIST_TEXT_LIMIT });
