import type { Field } from "@repo/contract/field/field-schema";
import { isRequiredOnCreate } from "@repo/contract/field/field-schema";
import { selectOptionText } from "@repo/contract/field/select-options";
import type { View } from "@repo/contract/view/view-schema";
import {
  OPERATORS_BY_VARIANT,
  REFERENCE_OPERATORS,
  RELATIVE_DATE_HELP,
} from "@repo/contract/filter/filter-schema";
import type { CrmObject, ObjectWithSchema } from "@repo/contract/object/object-schema";
import { writeRefusalOf } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/action/action-schema";
import { truncate } from "@repo/contract/text";
import type {
  DescribedAction,
  DescribedField,
  DescribedDataSource,
  DescribedObject,
  DescribedView,
  DescribeWorkspaceInput,
  ShortenedPart,
  WorkspaceDescription,
} from "@repo/contract/workspace/describe-schema";

import { db } from "@repo/db/drizzle-client";

import { loadPluginAvailability } from "../plugin/availability";
import type { RegistryOptions } from "../plugin/registry";
import { getPluginRegistry } from "../plugin/registry";
import { listPluginActionsByTarget } from "../plugin/runtime";
import type { WorkspaceContext } from "./workspace-context";
import { hasScope } from "./procedure-access";
import { listDataSources } from "../data-source/data-sources";
import { toField } from "../field/field-dto";
import { loadFieldRowsByObject } from "../object/metadata";
import { getObject, listObjects } from "../object/objects";
import { describeViewType } from "../view/view-types";
import { listViewsByObject } from "../view/views";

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

  if (description) {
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

  if (currency) {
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
  schema: ObjectWithSchema,
  context: {
    dataSourceNames: ReadonlyMap<string, string>;
    detail: DetailLevel;
    slugsById: ReadonlyMap<string, string>;
  },
) => {
  const maxFields = context.detail === "full" ? MAX_FIELDS_ONE_OBJECT : MAX_FIELDS;
  const { fields, object, views } = schema;
  const label = fields.find((field) => field.id === object.labelFieldId);

  const described: DescribedObject = {
    fields: fields
      .slice(0, maxFields)
      .map((field) => describeField(field, context.slugsById, context.detail)),
    canCreate: object.writeAccess.insert.allowed,
    canDelete: object.writeAccess.delete.allowed,
    canUpdate: object.writeAccess.update.allowed,
    dataSource: context.dataSourceNames.get(object.dataSourceId) ?? object.dataSourceId,
    labelField: label?.slug ?? null,
    name: object.labelPlural,
    singular: object.labelSingular,
    slug: object.slug,
    table: `${object.sourceSchema}.${object.sourceTable}`,
    views: views.map(describeView),
  };

  if (object.description) {
    described.description = object.description;
  }

  if (object.hidden) {
    described.hidden = true;
  }

  if (object.missing) {
    described.missing = true;
  }

  if (object.approxRows !== null) {
    described.approxRecords = object.approxRows;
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
  actions: readonly { action: PluginActionInfo; object: string | null }[],
) => {
  const byKey = new Map<string, { action: PluginActionInfo; objects: string[] }>();

  for (const { action, object } of actions) {
    const key = `${action.pluginId}/${action.id}`;
    const entry = byKey.get(key) ?? { action, objects: [] };

    if (object) {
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
  workspace: WorkspaceContext,
  schemas: readonly ObjectWithSchema[],
  options: RegistryOptions,
) => {
  if (!hasScope(workspace, "write")) {
    return null;
  }

  const targets = [null, ...schemas];
  const lists = await listPluginActionsByTarget(workspace, targets, options);

  return describeActions(
    lists.flatMap((actions, index) =>
      actions.map((action) => ({ action, object: targets[index]?.object.slug ?? null })),
    ),
  );
};

const schemasOf = async (workspace: WorkspaceContext, objects: readonly CrmObject[]) => {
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
  workspace: WorkspaceContext,
  input: DescribeWorkspaceInput,
  options: RegistryOptions = {},
) => {
  const { objects } = await listObjects(workspace);

  const [{ dataSources }, one, viewTypes] = await Promise.all([
    listDataSources(workspace),
    input.object ? getObject(workspace, input.object) : null,
    describeViewTypes(workspace.workspaceId),
  ]);

  const schemas = one ? [one] : await schemasOf(workspace, objects.slice(0, MAX_OBJECTS));
  const actions = await runnableActions(workspace, schemas, options);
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

      if (source.sample) {
        entry.sample = true;
      }

      return entry;
    }),
    dateFilters: RELATIVE_DATE_HELP,
    filterOperators: { ...OPERATORS_BY_VARIANT, reference: REFERENCE_OPERATORS },
    objects: schemas.map((schema) =>
      describeObject(schema, {
        dataSourceNames,
        detail: input.object ? "full" : "overview",
        slugsById,
      }),
    ),
    viewTypes,
  };

  if (actions) {
    described.actions = actions;
  }

  if (!input.object && objects.length > MAX_OBJECTS) {
    described.moreObjects = `${objects.length - MAX_OBJECTS} more objects not shown; describe one by its slug (objects_list names them all).`;
  }

  return described;
};
