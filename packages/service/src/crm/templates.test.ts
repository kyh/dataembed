import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { BUNDLED_SERVERS } from "@repo/bundled-plugins/server";
import type { TemplateObject } from "@repo/plugin-sdk/contributions/templates";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";

import { MANAGED_SYSTEM_COLUMNS } from "../datasource/managed/schema-manager";
import { createPluginRegistry, getPluginRegistry, registeredFieldType } from "../plugins/registry";
import { parseAttributeConfig, parseFieldValue } from "./field-types";
import type { RegisteredTemplate } from "./templates";
import { validateTemplate } from "./templates";

/** Templates are checked when the registry loads, so no sign-up meets a body it can't apply. */

const registry = getPluginRegistry();
const [sales] = registry.templates;
assert.ok(sales);
const [companies, people, deals] = sales.objects;
assert.ok(companies && people && deals);

/** The sales template binding `objects`, declared as their slugs unless `declared` says otherwise. */
const salesWith = (
  objects: readonly TemplateObject[],
  declared: readonly string[] = objects.map((object) => object.slug),
): RegisteredTemplate => ({
  ...sales,
  declaration: { ...sales.declaration, objects: declared },
  objects,
});

/** Companies with one more field, labelled `label`. */
const companiesLabelling = (label: string): TemplateObject => ({
  ...companies,
  fields: [...companies.fields, { label, slug: "website", type: "url" }],
});

/** Deals with these views instead of its own. */
const dealsViewing = (views: TemplateObject["views"]) =>
  salesWith([companies, people, { ...deals, views }]);

const refuses = (template: RegisteredTemplate, message: RegExp) =>
  assert.throws(() => validateTemplate(template, registry), {
    code: "bad_template",
    message,
    name: "PluginLoadError",
    pluginId: "crm-starter",
  });

/** A plugin `id` whose template `templateId` binds one object, Notes (slug `notes`) by default. */
const notesPlugin = (
  id: string,
  templateId: string,
  { labelPlural = "Notes", slug = "notes" } = {},
) => {
  const manifest = definePluginManifest({
    category: "data",
    contributes: {
      templates: [{ description: "Notes.", id: templateId, objects: [slug], title: "Notes" }],
    },
    description: "A test plugin.",
    icon: "box",
    id,
    name: id,
    tier: "default",
  });
  const server = definePluginServer(manifest, (api) =>
    api.templates.bind(templateId, {
      objects: [
        {
          description: "Notes.",
          fields: [{ isLabel: true, label: "Title", slug: "title", type: "text" }],
          icon: "box",
          labelPlural,
          labelSingular: "Note",
          slug,
        },
      ],
    }),
  );
  return { manifest, server };
};

/** A registry of core-fields and these plugins. */
const registryOf = (...plugins: readonly ReturnType<typeof notesPlugin>[]) => {
  const coreFields = BUNDLED_MANIFESTS.find((plugin) => plugin.id === "core-fields");
  assert.ok(coreFields);
  return createPluginRegistry([coreFields, ...plugins.map(({ manifest }) => manifest)], {
    "core-fields": BUNDLED_SERVERS["core-fields"],
    ...Object.fromEntries(plugins.map(({ manifest, server }) => [manifest.id, server])),
  });
};

describe("templates", () => {
  test("the bundled templates validate: crm-starter's sales, with Deals' Pipeline board", () => {
    assert.deepEqual(
      registry.templates.map((template) => template.id),
      ["crm-starter/sales"],
    );
    for (const template of registry.templates) {
      assert.doesNotThrow(() => validateTemplate(template, registry));
    }
    assert.deepEqual(sales.declaration.objects, ["companies", "people", "deals"]);
    assert.deepEqual(deals.views, [
      { name: "Pipeline", options: { groupBy: "stage" }, type: "kanban/board" },
    ]);
  });

  test("bound objects must be the declared slugs, in order", () => {
    const declared = sales.declaration.objects;
    refuses(
      salesWith([companies, people], declared),
      /binds companies, people, but its manifest declares companies, people, deals/u,
    );
    refuses(
      salesWith([companies, deals, people], declared),
      /binds companies, deals, people, but its manifest declares/u,
    );
  });

  test("a slug is used once: an object's, and a field's within its object", () => {
    refuses(salesWith([companies, companies]), /binds the object "companies" twice/u);
    const twice = { ...companies, fields: [...companies.fields, ...companies.fields.slice(0, 1)] };
    refuses(salesWith([twice, people, deals]), /the field slug "name" is taken/u);
    const ownColumn = {
      ...companies,
      fields: [
        ...companies.fields,
        { label: "Created", slug: "created_at", type: "date" } as const,
      ],
    };
    refuses(salesWith([ownColumn, people, deals]), /the field slug "created_at" is taken/u);
  });

  test("an object's name is used once, compared as its unique index compares it", () => {
    for (const labelPlural of ["COMPANIES", "companies", "Com‍panies", "Ｃｏｍｐａｎｉｅｓ"]) {
      refuses(
        salesWith([companies, { ...people, labelPlural }, deals]),
        new RegExp(`object "people": the name "${labelPlural}" is another object's`, "u"),
      );
    }
  });

  test("a field's label is used once in its object, compared as its unique index compares it", () => {
    for (const label of ["DOMAIN", "domain", "Do‍main"]) {
      refuses(
        salesWith([companiesLabelling(label), people, deals]),
        new RegExp(`object "companies": the field label "${label}" is taken`, "u"),
      );
    }
    assert.doesNotThrow(() =>
      validateTemplate(salesWith([companiesLabelling("Website"), people, deals]), registry),
    );
  });

  test("a field isn't labelled like a system column of its object", () => {
    const own = MANAGED_SYSTEM_COLUMNS.map(({ label }) => label);
    assert.deepEqual(own, ["Record ID", "Created", "Updated"]);
    for (const label of [...own, ...own.map((name) => name.toUpperCase()), "record id"]) {
      refuses(
        salesWith([companiesLabelling(label), people, deals]),
        new RegExp(
          `the field label "${label}" is taken, whatever its case \\(every object has Record ID, Created, Updated\\)`,
          "u",
        ),
      );
    }
  });

  test("a slug names a managed table or column: the slug rule, and no Postgres system column", () => {
    const capitalized = { ...companies, slug: "Companies" };
    refuses(
      salesWith([capitalized, people, deals]),
      /the object slug "Companies" isn't one: lowercase letters, digits and _/u,
    );
    refuses(
      salesWith([{ ...companies, slug: " companies" }, people, deals]),
      /the object slug " companies" isn't one/u,
    );
    const withField = (field: TemplateObject["fields"][number]) => ({
      ...people,
      fields: [...people.fields, field],
    });
    refuses(
      salesWith([companies, withField({ label: "Job", slug: "Job_Title", type: "text" }), deals]),
      /object "people": the field slug "Job_Title" isn't one/u,
    );
    refuses(
      salesWith([companies, withField({ label: "Row", slug: "2nd", type: "text" }), deals]),
      /the field slug "2nd" isn't one/u,
    );
    for (const slug of ["xmin", "ctid", "tableoid"]) {
      refuses(
        salesWith([companies, withField({ label: "System", slug, type: "text" }), deals]),
        new RegExp(`the field slug "${slug}" is reserved by Postgres`, "u"),
      );
    }
  });

  test("a reference points at an object made before it", () => {
    refuses(
      salesWith([people, companies, deals]),
      /object "people": the field "company" references "companies", which isn't an object made before it/u,
    );
    const selfReference = {
      ...companies,
      fields: [
        ...companies.fields,
        {
          label: "Parent",
          references: "companies",
          slug: "parent",
          type: "record_reference",
        } as const,
      ],
    };
    refuses(salesWith([selfReference, people, deals]), /references "companies"/u);
  });

  test("a field's type is one people add as a column: json is import-only", () => {
    const withJson = {
      ...companies,
      fields: [...companies.fields, { label: "Notes", slug: "notes", type: "json" } as const],
    };
    refuses(salesWith([withJson, people, deals]), /the field "notes" is JSON/u);
  });

  test("a view names the object's fields, and its type is registered", () => {
    refuses(
      dealsViewing([{ name: "Pipeline", options: { groupBy: "status" }, type: "kanban/board" }]),
      /the view "Pipeline"'s groupBy names "status", which is no field of it/u,
    );
    refuses(
      dealsViewing([{ name: "Pipeline", options: { groupBy: "amount" }, type: "kanban/board" }]),
      /a field of a type it doesn't take/u,
    );
    refuses(
      dealsViewing([{ name: "Pipeline", type: "kanban/board" }]),
      /the view "Pipeline": groupBy/u,
    );
    refuses(
      dealsViewing([
        { config: { sorts: [{ attributeId: "probability" }] }, name: "Likely", type: "table" },
      ]),
      /the view "Likely" names "probability", which is no field of it/u,
    );
    refuses(
      dealsViewing([{ name: "Gallery", type: "gallery" }]),
      /the view "Gallery" is of the type "gallery", which no plugin declares/u,
    );
  });

  test("a view shows each field in one column (the shared config schema's rule)", () => {
    refuses(
      dealsViewing([
        {
          config: {
            columns: [{ attributeId: "name" }, { attributeId: "stage" }, { attributeId: "name" }],
          },
          name: "Twice",
          type: "table",
        },
      ]),
      /the view "Twice": columns: Each attribute can appear in a view once/u,
    );
  });

  test("rows: a key is used once, and values, dates and refs name what exists", () => {
    const rows = companies.rows ?? [];
    const [first] = rows;
    assert.ok(first);
    refuses(
      salesWith([{ ...companies, rows: [...rows, first] }, people, deals]),
      /the row key "acme" is used twice/u,
    );
    refuses(
      salesWith([{ ...companies, rows: [{ values: { website: "x.example" } }] }, people, deals]),
      /a row's values name "website", which is no field of it/u,
    );
    const unknownCompany = { refs: { company: "umbrella" }, values: { name: "Alice" } };
    refuses(
      salesWith([companies, { ...people, rows: [unknownCompany] }, deals]),
      /a row's company names "umbrella", which is no row key of companies/u,
    );
    refuses(
      salesWith([companies, people, { ...deals, rows: [{ dates: { amount: 3 }, values: {} }] }]),
      /a row's dates name "amount", which is no date field of it/u,
    );
  });

  test("every sample value is stored as the record service would store it", () => {
    for (const template of registry.templates) {
      for (const object of template.objects) {
        const fields = new Map(object.fields.map((field) => [field.slug, field]));
        for (const row of object.rows ?? []) {
          for (const [slug, value] of Object.entries(row.values)) {
            const field = fields.get(slug);
            assert.ok(field && field.type !== "record_reference", `${object.slug}.${slug}`);
            const definition = registeredFieldType(field.type, registry);
            assert.ok(definition);
            const target = {
              config: parseAttributeConfig(definition, field.config ?? {}),
              id: slug,
              isNullable: true,
              label: field.label,
            };
            assert.deepEqual(
              parseFieldValue(definition, target, value),
              value,
              `${object.slug}.${slug}`,
            );
          }
        }
      }
    }
  });

  test("createPluginRegistry refuses an object slug two templates bind", () => {
    const first = notesPlugin("zz-notes", "notes");
    const second = notesPlugin("zz-more-notes", "more");
    assert.deepEqual(
      registryOf(first).templates.map((template) => template.id),
      ["zz-notes/notes"],
    );
    assert.throws(() => registryOf(first, second), {
      code: "bad_template",
      message:
        /template "zz-more-notes\/more" binds the object "notes", which template "zz-notes\/notes" binds too/u,
      name: "PluginLoadError",
      pluginId: "zz-more-notes",
    });
  });

  test("createPluginRegistry refuses an object name two templates bind, whatever its case", () => {
    const first = notesPlugin("zz-notes", "notes");
    const second = notesPlugin("zz-more-notes", "more", { labelPlural: "NOTES", slug: "memos" });
    assert.throws(() => registryOf(first, second), {
      code: "bad_template",
      message:
        /template "zz-more-notes\/more" binds the object name "notes", which template "zz-notes\/notes" binds too/u,
      name: "PluginLoadError",
      pluginId: "zz-more-notes",
    });
  });

  test("createPluginRegistry refuses a plugin whose template doesn't validate", () => {
    const manifest = definePluginManifest({
      category: "data",
      contributes: {
        templates: [{ description: "Notes.", id: "notes", objects: ["notes"], title: "Notes" }],
      },
      description: "A test plugin.",
      icon: "box",
      id: "zz-template",
      name: "zz-template",
      tier: "default",
    });
    const server = definePluginServer(manifest, (api) =>
      api.templates.bind("notes", {
        objects: [
          {
            description: "Notes.",
            fields: [{ label: "Body", slug: "body", type: "json" }],
            icon: "box",
            labelPlural: "Notes",
            labelSingular: "Note",
            slug: "notes",
          },
        ],
      }),
    );
    const coreFields = BUNDLED_MANIFESTS.find((plugin) => plugin.id === "core-fields");
    assert.ok(coreFields);
    assert.throws(
      () =>
        createPluginRegistry([coreFields, manifest], {
          "core-fields": BUNDLED_SERVERS["core-fields"],
          "zz-template": server,
        }),
      { code: "bad_template", name: "PluginLoadError", pluginId: "zz-template" },
    );
  });
});
