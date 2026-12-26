import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { Field } from "@repo/contract/field/field-schema";
import { isRequiredOnCreate } from "@repo/contract/field/field-schema";
import { selectOptionText } from "@repo/contract/field/select-options";
import {
  NESTED_FILTER_HELP,
  OPERATORS_BY_VARIANT,
  REFERENCE_OPERATORS,
  RELATIVE_DATE_HELP,
} from "@repo/contract/filter/filter-schema";
import { SQL_CONDITION_HELP } from "@repo/contract/filter/sql-condition";
import type { DataObject, ObjectDetail } from "@repo/contract/object/object-schema";
import { allowedWritesOf, writeRefusalOf } from "@repo/contract/object/object-schema";
import { truncate } from "@repo/contract/text";
import type { View } from "@repo/contract/view/view-schema";
import type {
  DescribedAction,
  DescribedDataSource,
  DescribedField,
  DescribedObject,
  DescribedView,
  DescribeWorkspaceInput,
  ShortenedPart,
  WorkspaceDescription,
} from "@repo/contract/workspace/describe-schema";
import { db } from "@repo/db/drizzle-client";

import { listDataSources } from "../data-source/data-sources.ts";
import { toField } from "../field/field-dto.ts";
import { loadFieldRowsByObject } from "../object/metadata.ts";
import { listObjects } from "../object/object-list.ts";
import { getObject } from "../object/objects.ts";
import { loadPluginAvailability } from "../plugin/availability.ts";
import { listPluginActionsByTarget } from "../plugin/plugins.ts";
import type { RegistryOptions } from "../plugin/registry.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import { describeViewType } from "../view/view-types.ts";
import { listViewsByObject } from "../view/views.ts";
import { hasScope } from "./procedure-access.ts";
import type { OpenedWorkspace } from "./workspace-context.ts";

const MAX_OBJECTS = 50;
const MAX_FIELDS = 60;
const MAX_FIELDS_ONE_OBJECT = 300;
const MAX_OPTIONS = 30;
const TEXT_LIMIT = 300;

type DetailLevel = "full" | "overview";

const flagsOf = (field: Field) => {
  const flags: Partial<DescribedField> = {};

  if (field.missing) {
    flags.missing = true;
  }

  if (field.hidden) {
    flags.hidden = true;
  }

  const { create, update } = field.writable;

  if (!create && !update) {
    flags.readOnly = true;
  } else if (!update) {
    flags.createOnly = true;
  }

  if (isRequiredOnCreate(field, field.writable)) {
    flags.required = true;
  }

  if (field.isArray) {
    flags.multiple = true;
  }

  if (!field.sortable) {
    flags.sortable = false;
  }

  return flags;
};

const describedFilterOf = ({ filterVariant, type }: Field) => {
  if (filterVariant === null) {
    return null;
  }

  return type === "record_reference" ? "reference" : filterVariant;
};

const longPartsOf = (field: Field, detail: DetailLevel) => {
  const parts: Partial<DescribedField> = {};
  const shortened: ShortenedPart[] = [];
  const short = detail === "overview";
  const { description } = field;

  if (description !== null && description !== "") {
    parts.description = short ? truncate(description, TEXT_LIMIT) : description;

    if (parts.description !== description) {
      shortened.push("description");
    }
  }

  const { ai, options } = field.config;

  if (ai) {
    parts.aiPrompt = short ? truncate(ai.prompt, TEXT_LIMIT) : ai.prompt;

    if (parts.aiPrompt !== ai.prompt) {
      shortened.push("aiPrompt");
    }
  }

  if (options && options.length > 0) {
    const told = short ? options.slice(0, MAX_OPTIONS) : options;
    parts.options = told.map(selectOptionText);

    if (told.length < options.length) {
      shortened.push("options");
    }
  }

  if (shortened.length > 0) {
    parts.truncated = shortened;
  }

  return parts;
};

export const describeField = (
  field: Field,
  slugsById: ReadonlyMap<string, string>,
  detail: DetailLevel,
) => {
  const described: DescribedField = {
    column: field.sourceColumn,
    label: field.label,
    slug: field.slug,
    type: field.type,
    ...flagsOf(field),
    ...longPartsOf(field, detail),
  };

  const filter = describedFilterOf(field);

  if (filter !== null) {
    described.filter = filter;
  }

  const { currency, reference } = field.config;

  if (reference) {
    described.references = slugsById.get(reference.targetObjectId) ?? reference.targetObjectId;
  }

  if (currency !== undefined) {
    described.currency = currency;
  }

  return described;
};

const describeView = (view: View) => {
  const described: DescribedView = { id: view.id, name: view.name, type: view.type };

  if (view.typeState !== "available") {
    described.typeState = view.typeState;
  }

  return described;
};

const describeViewTypes = async (workspaceId: string) => {
  const registry = getPluginRegistry();
  const availability = await loadPluginAvailability(workspaceId, { registry });

  return [...registry.viewTypes.values()].flatMap((viewType) =>
    availability.isOn(viewType.pluginId) ? [describeViewType(viewType)] : [],
  );
};

const describeObject = (
  { fields, object, views }: ObjectDetail,
  context: {
    dataSourceNames: ReadonlyMap<string, string>;
    detail: DetailLevel;
    slugsById: ReadonlyMap<string, string>;
  },
) => {
  const maxFields = context.detail === "full" ? MAX_FIELDS_ONE_OBJECT : MAX_FIELDS;
  const label = fields.find((field) => field.id === object.labelFieldId);

  const described: DescribedObject = {
    fields: fields
      .slice(0, maxFields)
      .map((field) => describeField(field, context.slugsById, context.detail)),
    dataSource: context.dataSourceNames.get(object.dataSourceId) ?? object.dataSourceId,
    labelField: label?.slug ?? null,
    name: object.labelPlural,
    singular: object.labelSingular,
    slug: object.slug,
    table: `${object.sourceSchema}.${object.sourceTable}`,
    views: views.map(describeView),
    writes: allowedWritesOf(object.writeAccess),
  };

  if (object.description !== null && object.description !== "") {
    described.description = object.description;
  }

  if (object.hidden) {
    described.hidden = true;
  }

  if (object.missing) {
    described.missing = true;
  }

  if (object.approxRecords !== null) {
    described.approxRecords = object.approxRecords;
  }

  const refusal = writeRefusalOf(object.writeAccess);

  if (refusal) {
    described.writeRefusal = refusal.reason;
  }

  if (object.keyColumns === null) {
    described.keyless = true;
  }

  if (fields.length > maxFields) {
    described.moreFields = `${fields.length - maxFields} more; describe the workspace with object "${object.slug}" for all of them.`;
  }

  return described;
};

const describeActions = (
  actions: readonly { action: PluginActionSummary; object: string | null }[],
) => {
  const byKey = new Map<string, { action: PluginActionSummary; objects: string[] }>();

  for (const { action, object } of actions) {
    const key = `${action.pluginId}/${action.id}`;
    const entry = byKey.get(key) ?? { action, objects: [] };

    if (object !== null && object !== "") {
      entry.objects.push(object);
    }

    byKey.set(key, entry);
  }

  return [...byKey.values()].map(({ action, objects }) => {
    const described: DescribedAction = {
      actionId: action.id,
      description: action.description,
      input: action.input,
      pluginId: action.pluginId,
      target: action.target,
      title: action.title,
    };

    if (objects.length > 0) {
      described.objects = objects;
    }

    return described;
  });
};

const runnableActions = async (
  workspace: OpenedWorkspace,
  details: readonly ObjectDetail[],
  options: RegistryOptions,
) => {
  if (workspace.role === "visitor" || !hasScope(workspace, "write")) {
    return null;
  }

  const targets = [null, ...details];
  const lists = await listPluginActionsByTarget(workspace, targets, options);

  return describeActions(
    lists.flatMap((actions, index) =>
      actions.map((action) => ({ action, object: targets[index]?.object.slug ?? null })),
    ),
  );
};

const loadDetails = async (workspace: OpenedWorkspace, objects: readonly DataObject[]) => {
  const fields = await loadFieldRowsByObject(
    db,
    workspace.workspaceId,
    objects.map((object) => object.id),
  );

  const views = await listViewsByObject(db, workspace, fields);

  return objects.map((object) => ({
    fields: (fields.get(object.id) ?? []).map((row) => toField(row, object)),
    object,
    views: views.get(object.id) ?? [],
  }));
};

export const describeWorkspace = async (
  workspace: OpenedWorkspace,
  input: DescribeWorkspaceInput,
  options: RegistryOptions = {},
) => {
  const { objects } = await listObjects(workspace);

  const [{ dataSources }, one, viewTypes] = await Promise.all([
    listDataSources(workspace),
    input.object !== undefined && input.object !== "" ? getObject(workspace, input.object) : null,
    describeViewTypes(workspace.workspaceId),
  ]);

  const details = one ? [one] : await loadDetails(workspace, objects.slice(0, MAX_OBJECTS));
  const actions = await runnableActions(workspace, details, options);
  const slugsById = new Map(objects.map((object) => [object.id, object.slug]));
  const dataSourceNames = new Map(dataSources.map((source) => [source.id, source.name]));

  const described: WorkspaceDescription = {
    dataSources: dataSources.map((source) => {
      const entry: DescribedDataSource = {
        accessMode: source.accessMode,
        health: source.health,
        name: source.name,
        objects: objects
          .filter((object) => object.dataSourceId === source.id)
          .map((object) => object.slug),
      };

      if (source.demo) {
        entry.demo = true;
      }

      return entry;
    }),
    dateFilters: RELATIVE_DATE_HELP,
    nestedFilters: NESTED_FILTER_HELP,
    sqlConditions: SQL_CONDITION_HELP,
    filterOperators: { ...OPERATORS_BY_VARIANT, reference: REFERENCE_OPERATORS },
    objects: details.map((objectDetail) =>
      describeObject(objectDetail, {
        dataSourceNames,
        detail: input.object !== undefined && input.object !== "" ? "full" : "overview",
        slugsById,
      }),
    ),
    viewTypes,
  };

  if (actions) {
    described.actions = actions;
  }

  if ((input.object === undefined || input.object === "") && objects.length > MAX_OBJECTS) {
    described.moreObjects = `${objects.length - MAX_OBJECTS} more objects not shown; describe one by its slug (objects_list names them all).`;
  }

  return described;
};
