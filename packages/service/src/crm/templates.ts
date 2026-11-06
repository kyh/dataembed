/**
 * Templates as the service resolves them (`registry.templates`): what a plugin's manifest declares
 * (the plugin card's view of it) joined with the body its server entry binds (objects, fields,
 * views and sample rows), in bundled order.
 *
 * Every new workspace gets every template (`bootstrapWorkspace`), so a body that can't be applied
 * would fail every sign-up: `validateTemplates` refuses it when the registry loads instead, with
 * `bad_template`. Templates name everything by slug: an object's references and rows name earlier
 * objects of the same template, and its views and rows name its own fields.
 */
import type { RefAttribute } from "@repo/contract/crm/attribute-ref";
import { resolveAttributeRefs } from "@repo/contract/crm/attribute-ref";
import { viewSharedConfigSchema } from "@repo/contract/crm/view-schema";
import { slugSchema } from "@repo/contract/object/object-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import type {
  TemplateContribution,
  TemplateField,
  TemplateObject,
  TemplateView,
} from "@repo/plugin-sdk/contributions/templates";
import { PluginLoadError } from "@repo/plugin-sdk/errors";

import {
  MANAGED_SYSTEM_COLUMNS,
  POSTGRES_SYSTEM_COLUMNS,
} from "../datasource/managed/schema-manager";
import type { PluginRegistry, RegisteredContributionBase } from "../plugins/registry";
import { firstIssueText } from "./errors";

export interface RegisteredTemplate extends RegisteredContributionBase {
  declaration: TemplateContribution;
  /** The bound body's objects, in creation order. */
  objects: readonly TemplateObject[];
}

/** What a template is checked against: the field and view types every plugin registered. */
type TemplateTypes = Pick<PluginRegistry, "fieldTypes" | "viewTypes">;

/** Refuses with one sentence of what is wrong. */
type Fail = (detail: string) => PluginLoadError;

/** The columns every managed object has of its own (`createManagedObject`): no field takes them. */
const OWN_COLUMNS: ReadonlySet<string> = new Set(
  MANAGED_SYSTEM_COLUMNS.map(({ column }) => column),
);

const listed = (slugs: readonly string[]) => (slugs.length === 0 ? "none" : slugs.join(", "));

const OWN_LABELS = MANAGED_SYSTEM_COLUMNS.map(({ label }) => label);

/** A slug exactly as `slugSchema` reads it: it names its managed table or column as given. */
const isSlug = (slug: string) => slugSchema.safeParse(slug).data === slug;

const SLUG_RULE = "lowercase letters, digits and _, starting with a letter (at most 63)";

/** A field as a view option's attribute reference sees it: named by its slug, which is its id here. */
const refAttribute = (field: TemplateField): RefAttribute => ({
  id: field.slug,
  label: field.label,
  slug: field.slug,
  type: field.type,
});

/** A non-reference field's type is one people add as a column (json is import-only). */
const checkFieldType = (
  field: TemplateField,
  earlier: ReadonlyMap<string, ReadonlySet<string>>,
  types: TemplateTypes,
  fail: Fail,
) => {
  if (field.type === "record_reference") {
    if (!earlier.has(field.references)) {
      throw fail(
        `the field "${field.slug}" references "${field.references}", which isn't an object made before it`,
      );
    }
    return;
  }
  const definition = types.fieldTypes.get(field.type);
  if (!definition?.managedColumn || !definition.offered) {
    throw fail(
      `the field "${field.slug}" is ${definition?.label ?? field.type}: a template's fields are types people add as columns`,
    );
  }
};

/** Its type is registered, its config names fields of the object, its options parse. */
const checkView = (
  view: TemplateView,
  fields: ReadonlyMap<string, TemplateField>,
  types: TemplateTypes,
  fail: Fail,
) => {
  const what = `the view "${view.name}"`;
  const viewType = types.viewTypes.get(view.type);
  if (!viewType) {
    throw fail(`${what} is of the type "${view.type}", which no plugin declares`);
  }
  const config = viewSharedConfigSchema.safeParse(view.config ?? {});
  if (!config.success) {
    throw fail(`${what}: ${firstIssueText(config.error)}`);
  }
  const { columns, filter, sorts } = config.data;
  const unknown = [...columns, ...filter.conditions, ...sorts].find(
    ({ attributeId }) => !fields.has(attributeId),
  );
  if (unknown) {
    throw fail(`${what} names "${unknown.attributeId}", which is no field of it`);
  }
  const resolved = resolveAttributeRefs(
    view.options ?? {},
    viewType.attributeRefs,
    [...fields.values()].map(refAttribute),
  );
  if (!resolved.ok) {
    throw fail(
      `${what}'s ${resolved.key} names "${resolved.name}", ${resolved.reason === "unknown" ? "which is no field of it" : "a field of a type it doesn't take"}`,
    );
  }
  const options = viewType.declaration.options.safeParse(resolved.options);
  if (!options.success) {
    throw fail(`${what}: ${firstIssueText(options.error)}`);
  }
};

/**
 * Its rows' keys are unique; values name its fields, dates its date fields, and refs its
 * reference fields, each naming a row key of the object it points at. Returns its row keys.
 */
const checkRows = (
  object: TemplateObject,
  fields: ReadonlyMap<string, TemplateField>,
  earlier: ReadonlyMap<string, ReadonlySet<string>>,
  types: TemplateTypes,
  fail: Fail,
): ReadonlySet<string> => {
  const keys = new Set<string>();
  const isDate = (field: TemplateField | undefined) =>
    field !== undefined && types.fieldTypes.get(field.type)?.filterVariant === "date";
  for (const row of object.rows ?? []) {
    if (row.key !== undefined) {
      if (keys.has(row.key)) {
        throw fail(`the row key "${row.key}" is used twice`);
      }
      keys.add(row.key);
    }
    for (const slug of Object.keys(row.values)) {
      const field = fields.get(slug);
      if (!field || field.type === "record_reference") {
        throw fail(
          `a row's values name "${slug}", which is no field of it (references go in refs)`,
        );
      }
    }
    for (const slug of Object.keys(row.dates ?? {})) {
      if (!isDate(fields.get(slug))) {
        throw fail(`a row's dates name "${slug}", which is no date field of it`);
      }
    }
    for (const [slug, key] of Object.entries(row.refs ?? {})) {
      const field = fields.get(slug);
      if (field?.type !== "record_reference") {
        throw fail(`a row's refs name "${slug}", which is no reference field of it`);
      }
      if (!earlier.get(field.references)?.has(key)) {
        throw fail(`a row's ${slug} names "${key}", which is no row key of ${field.references}`);
      }
    }
  }
  return keys;
};

/**
 * Refuses (`PluginLoadError` "bad_template") a template bootstrap couldn't apply: bound objects
 * that aren't the declared slugs in order; a slug that can't name a managed table or column (or
 * names a Postgres system column), or is used twice; two objects of one name, two fields of one
 * label or a field labelled as a system column's (names compare as their unique indexes do,
 * `nameKey`); a reference to an object that isn't made before it; a field type people can't add
 * as a column; a view of an unknown type, with a config the shared config schema refuses (a field
 * in two columns) or naming an unknown field; a row key used twice, or a row naming an unknown
 * field or row key.
 */
export const validateTemplate = (template: RegisteredTemplate, types: TemplateTypes) => {
  const failIn =
    (where: string): Fail =>
    (detail) =>
      new PluginLoadError("bad_template", template.pluginId, `${where}: ${detail}`);
  const fail = failIn(`template "${template.localId}"`);
  const slugs = template.objects.map((object) => object.slug);
  const declared = template.declaration.objects;
  const twice = slugs.find((slug, index) => slugs.indexOf(slug) !== index);
  if (twice !== undefined) {
    throw fail(`it binds the object "${twice}" twice`);
  }
  const notSlug = slugs.find((slug) => !isSlug(slug));
  if (notSlug !== undefined) {
    throw fail(`the object slug "${notSlug}" isn't one: ${SLUG_RULE}`);
  }
  if (slugs.length !== declared.length || slugs.some((slug, index) => slug !== declared[index])) {
    throw fail(`it binds ${listed(slugs)}, but its manifest declares ${listed(declared)}`);
  }
  /** The objects made so far, with their row keys: what a reference may point at. */
  const earlier = new Map<string, ReadonlySet<string>>();
  const names = new Set<string>();
  for (const object of template.objects) {
    const failOn = failIn(`template "${template.localId}", object "${object.slug}"`);
    const name = nameKey(object.labelPlural);
    if (names.has(name)) {
      throw failOn(`the name "${object.labelPlural}" is another object's, whatever its case`);
    }
    names.add(name);
    const fields = new Map<string, TemplateField>();
    const labels = new Set(OWN_LABELS.map(nameKey));
    for (const field of object.fields) {
      if (!isSlug(field.slug)) {
        throw failOn(`the field slug "${field.slug}" isn't one: ${SLUG_RULE}`);
      }
      if (POSTGRES_SYSTEM_COLUMNS.has(field.slug)) {
        throw failOn(`the field slug "${field.slug}" is reserved by Postgres`);
      }
      if (fields.has(field.slug) || OWN_COLUMNS.has(field.slug)) {
        throw failOn(`the field slug "${field.slug}" is taken`);
      }
      const label = nameKey(field.label);
      if (labels.has(label)) {
        throw failOn(
          `the field label "${field.label}" is taken, whatever its case (every object has ${listed(OWN_LABELS)})`,
        );
      }
      labels.add(label);
      fields.set(field.slug, field);
      checkFieldType(field, earlier, types, failOn);
    }
    for (const view of object.views ?? []) {
      checkView(view, fields, types, failOn);
    }
    earlier.set(object.slug, checkRows(object, fields, earlier, types, failOn));
  }
};

/** Refuses a key (`what` it is of an object) that two templates' objects share. */
const refuseShared = (
  templates: readonly RegisteredTemplate[],
  what: string,
  keyOf: (object: TemplateObject) => string,
) => {
  const usedBy = new Map<string, RegisteredTemplate>();
  for (const template of templates) {
    for (const object of template.objects) {
      const key = keyOf(object);
      const other = usedBy.get(key);
      if (other && other !== template) {
        throw new PluginLoadError(
          "bad_template",
          template.pluginId,
          `template "${template.id}" binds ${what} "${key}", which template "${other.id}" binds too`,
        );
      }
      usedBy.set(key, template);
    }
  }
};

/**
 * Refuses (`bad_template`) what `bootstrapWorkspace` couldn't apply to a new workspace: each
 * template as `validateTemplate` checks it, and an object slug or name (`nameKey`) two templates
 * bind (every template's objects are made in the one workspace, where each is taken once).
 */
export const validateTemplates = (
  templates: readonly RegisteredTemplate[],
  types: TemplateTypes,
) => {
  refuseShared(templates, "the object", (object) => object.slug);
  refuseShared(templates, "the object name", (object) => nameKey(object.labelPlural));
  for (const template of templates) {
    validateTemplate(template, types);
  }
};
