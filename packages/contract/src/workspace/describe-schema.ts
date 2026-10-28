/**
 * `workspace.describe`: the workspace as an agent starts from it, in the names agent inputs take
 * (object and attribute slugs, data source names, view ids), with the help every filter needs
 * served once here rather than in each tool that takes a filter.
 */
import { z } from "zod";

import type { FilterVariant } from "../crm/attribute-schema";
import type { FilterOperator } from "../crm/filter-schema";
import { objectRefSchema } from "../crm/ref-schema";
import type { JsonObject, JsonValue } from "../crm/value-schema";
import type {
  AccessMode,
  DataSourceKind,
  DataSourceStatus,
} from "../data-source/data-source-schema";
import type { ActionTargetKind } from "../plugin/plugin-schema";

export const describeWorkspaceInput = z.object({
  object: objectRefSchema
    .optional()
    .describe("Describe only this object, with every one of its attributes"),
});
export type DescribeWorkspaceInput = z.infer<typeof describeWorkspaceInput>;

/**
 * Which operators `filterOperators` lists for an attribute: its field type's filter variant, or
 * `reference` for a reference (filtered by the ids of records it points at).
 */
export type DescribedFilter = FilterVariant | "reference";

/** The parts of an attribute the workspace overview shortens (describing its object doesn't). */
export type ShortenedPart = "config" | "description" | "options";

/** An attribute as agents name and use it. Flags are left out when they don't apply. */
export interface DescribedAttribute {
  /** A plugin type's own config (an AI field's prompt, …). */
  config?: JsonValue;
  /** ISO 4217 code of a `currency` attribute. */
  currency?: string;
  description?: string;
  /** Which operators `filterOperators` lists for it. */
  filter: DescribedFilter;
  /** Hidden everywhere in the app; still readable and writable. */
  hidden?: true;
  label: string;
  /**
   * Its column is gone from the table (a sync found it missing): it reads as empty and can't be
   * written, filtered or sorted until the column is back.
   */
  missing?: true;
  /** Holds a list of values. */
  multiple?: true;
  /** Select options as `value` or `value (label)`; values are what records store. */
  options?: string[];
  /** Can't be written (a system or generated column). */
  readOnly?: true;
  /** The slug of the object a reference points at; values are that object's record ids. */
  references?: string;
  /** A record can't be created without it. */
  required?: true;
  slug: string;
  /** Stored in dataembed rather than the table: filterable, not sortable. */
  sortable?: false;
  /**
   * What the workspace overview shortened: its description or config cut at 300 characters, its
   * options at 30. Describing its object (`object`) gives every part in full.
   */
  truncated?: ShortenedPart[];
  type: string;
}

export interface DescribedObject {
  /** The table's row estimate. */
  approxRecords?: number;
  attributes: DescribedAttribute[];
  canCreate: boolean;
  canDelete: boolean;
  canUpdate: boolean;
  /** The data source (by name) its table lives in. */
  dataSource: string;
  description?: string;
  /** The attribute (slug) whose value names a record, or null. */
  labelAttribute: string | null;
  /** How many attributes were left out, and how to see them. */
  moreAttributes?: string;
  name: string;
  /** Said of objects whose records can't be opened or changed (no primary key). */
  note?: string;
  singular: string;
  slug: string;
  views: { id: string; name: string }[];
}

export interface DescribedDataSource {
  accessMode: AccessMode;
  kind: DataSourceKind;
  name: string;
  /** Slugs of the objects imported from it. */
  objects: string[];
  status: DataSourceStatus;
}

/** A plugin action an agent may run with `plugins_run_action`. */
export interface DescribedAction {
  actionId: string;
  /** For attribute actions: the attribute types it runs on (absent: any). */
  attributeTypes?: string[];
  description: string;
  /** JSON Schema of the action's `input`. */
  input: JsonObject;
  /** Slugs of the objects it is offered on (absent for workspace actions). */
  objects?: string[];
  pluginId: string;
  target: ActionTargetKind;
  title: string;
}

export interface WorkspaceDescription {
  /** The plugin actions the caller may run; only for callers that run plugins (`plugins:run`). */
  actions?: DescribedAction[];
  dataSources: DescribedDataSource[];
  /** What `isRelativeToToday` matches, and how to filter a range. */
  dateFilters: string;
  /** The operators each attribute's `filter` accepts. */
  filterOperators: Readonly<Record<DescribedFilter, readonly FilterOperator[]>>;
  /** How many objects were left out. */
  moreObjects?: string;
  objects: DescribedObject[];
}
