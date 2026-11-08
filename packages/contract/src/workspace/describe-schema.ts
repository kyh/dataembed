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
import type { ViewTypeState } from "../crm/view-schema";
import type { AccessMode, DataSourceStatus } from "../data-source/data-source-schema";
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
type DescribedFilter = FilterVariant | "reference";

/** The parts of an attribute the workspace overview shortens (describing its object doesn't). */
export type ShortenedPart = "aiPrompt" | "config" | "description" | "options";

/** An attribute as agents name and use it. Flags are left out when they don't apply. */
export interface DescribedAttribute {
  /** The prompt AI fill uses for this column, with `{{field}}` placeholders. */
  aiPrompt?: string;
  /** A plugin type's own config. */
  config?: JsonValue;
  /**
   * Set when a record is created, never changed after: a key column, or a column the database
   * lets dataembed insert but not update.
   */
  createOnly?: true;
  /** ISO 4217 code of a `currency` attribute. */
  currency?: string;
  description?: string;
  /** Which operators `filterOperators` lists for it; left out when it can't be filtered. */
  filter?: DescribedFilter;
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
  /**
   * Can't be written: a generated or missing column, or one the object's source doesn't let
   * dataembed write (see the object's `canCreate` and `canUpdate`).
   */
  readOnly?: true;
  /** The slug of the object a reference points at; values are that object's record ids. */
  references?: string;
  /** A record can't be created without it: its column is NOT NULL and has no default. */
  required?: true;
  slug: string;
  /** Records can't be sorted by it: it is stored in dataembed, or its column is gone. */
  sortable?: false;
  /**
   * What the workspace overview shortened: its description, AI prompt or config cut at 300
   * characters, its options at 30. Describing its object (`object`) gives every part in full.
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
  /** Its views you see, in order; `typeState` only when the type can't show (it shows as a table). */
  views: DescribedView[];
}

/** A view of an object as agents name it (`viewId`, `views_update`). */
export interface DescribedView {
  id: string;
  name: string;
  /** Only you see it. */
  personal?: true;
  type: string;
  typeState?: Exclude<ViewTypeState, "available">;
}

/** A view type `views_create` takes, with the options a view of it takes. */
export interface DescribedViewType {
  description: string;
  /** JSON Schema (input side) of its options; attribute options name a field by slug. */
  options: JsonObject;
  title: string;
  type: string;
}

export interface DescribedDataSource {
  accessMode: AccessMode;
  name: string;
  /** Slugs of the objects of its tables. */
  objects: string[];
  /** The sample database: rebuilt every day, so changes to it don't last. */
  sample?: true;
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
  /** The plugin actions the caller may run; only for callers with the write scope. */
  actions?: DescribedAction[];
  dataSources: DescribedDataSource[];
  /** What `isRelativeToToday` matches, and how to filter a range. */
  dateFilters: string;
  /** The operators each attribute's `filter` accepts. */
  filterOperators: Readonly<Record<DescribedFilter, readonly FilterOperator[]>>;
  /** How many objects were left out. */
  moreObjects?: string;
  objects: DescribedObject[];
  /** The view types `views_create` takes here (those whose plugin is on). */
  viewTypes: DescribedViewType[];
}
