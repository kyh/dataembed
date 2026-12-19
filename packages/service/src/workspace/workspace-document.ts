import { presentFieldRefs } from "@repo/contract/field/field-ref";
import { changeLayer, valuesOf } from "@repo/contract/layer/layers";
import type { LayoutTarget } from "@repo/contract/layout/layout-schema";
import { inCurrentFormat } from "@repo/contract/plugin/workspace-plugin-format";
import { WORKSPACE_PLUGIN_LAYER_PATH } from "@repo/contract/plugin/workspace-plugin-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import { viewOf } from "@repo/contract/view/view-layer";
import { viewConfigWithSlugs } from "@repo/contract/view/view-slugs";
import type {
  DocumentLayout,
  InstallDocumentInput,
  WorkspaceDocument,
} from "@repo/contract/workspace/workspace-document";
import {
  documentInCurrentFormat,
  WORKSPACE_DOCUMENT_FORMAT,
  workspaceDocumentSchema,
} from "@repo/contract/workspace/workspace-document";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { objects, views } from "@repo/db/drizzle-schema";

import { badRequest, firstIssueText } from "../errors.ts";
import { reorderFields, updateField } from "../field/fields.ts";
import { readPluginLayers, readViewLayers, writeLayers } from "../layer/layers.ts";
import { everyoneLayoutOf, replaceEveryoneLayout } from "../layout/layouts.ts";
import { loadObjectSchema, loadObjectSchemas, resolveField } from "../object/metadata.ts";
import { reorderObjects, updateObject } from "../object/objects.ts";
import { bindSlots } from "../plugin/bind-slots.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import { pluginLayerTarget, workableManifest } from "../plugin/workspace-plugins.ts";
import { createView, saveViewForEveryone, viewFromInput } from "../view/views.ts";
import type { WorkspaceContext } from "./workspace-context.ts";

type Schema = Awaited<ReturnType<typeof loadObjectSchema>>;

const everyoneReader = (workspaceId: string) => ({ userId: null, workspaceId });

const objectEntriesOf = (schemas: readonly Schema[]) =>
  schemas.map(({ fields, object }) => ({
    description: object.description,
    hidden: object.hidden,
    icon: object.icon,
    labelField: fields.find((field) => field.id === object.labelFieldId)?.slug ?? null,
    labelPlural: object.labelPlural,
    labelSingular: object.labelSingular,
    object: object.slug,
  }));

const fieldEntriesOf = (schemas: readonly Schema[]) =>
  schemas.flatMap(({ fields, object }) =>
    fields
      .filter((field) => !field.missing)
      .map((field) => ({
        config: field.config,
        description: field.description,
        field: field.slug,
        hidden: field.hidden,
        label: field.label,
        object: object.slug,
        type: field.type,
      })),
  );

const viewEntriesOf = async (workspaceId: string, schemas: readonly Schema[]) => {
  const byObject = new Map(schemas.map((schema) => [schema.object.id, schema]));

  const rows = await db
    .select()
    .from(views)
    .innerJoin(objects, eq(objects.id, views.objectId))
    .where(eq(views.workspaceId, workspaceId))
    .orderBy(asc(objects.position), asc(views.position), asc(views.createdAt));

  const layers = await readViewLayers(
    db,
    everyoneReader(workspaceId),
    rows.map(({ views: row }) => row.id),
  );

  const { viewTypes } = getPluginRegistry();

  return rows.flatMap(({ views: row }) => {
    const schema = byObject.get(row.objectId);
    const stored = layers.get(row.id);

    if (!schema || !stored) {
      return [];
    }

    const slugs = new Map(schema.fields.map((field) => [field.id, field.slug]));
    const { config, type } = viewOf(valuesOf(stored.everyone));
    const refs = viewTypes.get(type)?.fieldRefs ?? new Map();

    return [
      {
        config: viewConfigWithSlugs(config, slugs),
        name: row.name,
        object: schema.object.slug,
        options: presentFieldRefs(config.options[type] ?? {}, refs, (id) => slugs.get(id)),
        type,
      },
    ];
  });
};

const layoutEntriesOf = async (workspace: WorkspaceContext, schemas: readonly Schema[]) => {
  const pages: LayoutTarget[] = [
    { surface: "shell" },
    { surface: "home" },
    ...schemas.flatMap(({ object }) =>
      object.keyColumns === null ? [] : [{ object: object.slug, surface: "record" as const }],
    ),
  ];

  const docs = await Promise.all(
    pages.map(async (page) => ({ doc: await everyoneLayoutOf(workspace, page), page })),
  );

  const theme = docs.find(({ page }) => page.surface === "shell")?.doc.theme;

  const layouts = docs.flatMap(({ doc, page }) =>
    Object.keys(doc.items).length === 0 && Object.keys(doc.order).length === 0
      ? []
      : [
          {
            ...(page.object !== undefined && { object: page.object }),
            sections: { items: doc.items, order: doc.order },
            surface: page.surface,
          } satisfies DocumentLayout,
        ],
  );

  return { layouts, theme };
};

const pluginEntriesOf = async (workspaceId: string) => {
  const layers = await readPluginLayers(db, everyoneReader(workspaceId));

  return [...layers.values()]
    .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .flatMap(({ layers: stored }) => {
      const manifest = jsonObjectSchema.safeParse(
        inCurrentFormat(stored.everyone[WORKSPACE_PLUGIN_LAYER_PATH]?.value ?? null),
      );

      return manifest.success ? [manifest.data] : [];
    });
};

/** Everyone's config as one document, objects and fields by slug: nobody's own changes in it. */
export const exportWorkspaceDocument = async (workspace: WorkspaceContext) => {
  const rows = await db
    .select({ id: objects.id })
    .from(objects)
    .where(and(eq(objects.workspaceId, workspace.workspaceId), eq(objects.missing, false)))
    .orderBy(asc(objects.position), asc(objects.createdAt));

  const schemas = await loadObjectSchemas(
    db,
    workspace.workspaceId,
    rows.map(({ id }) => id),
  );

  const [viewEntries, { layouts, theme }, plugins] = await Promise.all([
    viewEntriesOf(workspace.workspaceId, schemas),
    layoutEntriesOf(workspace, schemas),
    pluginEntriesOf(workspace.workspaceId),
  ]);

  return workspaceDocumentSchema.parse({
    fields: fieldEntriesOf(schemas),
    format: WORKSPACE_DOCUMENT_FORMAT,
    layouts,
    objects: objectEntriesOf(schemas),
    plugins,
    ...(theme !== undefined && { theme }),
    views: viewEntries,
  });
};

const parsedDocument = async (workspace: WorkspaceContext, input: InstallDocumentInput) => {
  const bound = await bindSlots(db, workspace.workspaceId, input.document, input.bindings ?? {});
  const parsed = workspaceDocumentSchema.safeParse(documentInCurrentFormat(bound));

  if (!parsed.success) {
    throw badRequest(`This document doesn't check: ${firstIssueText(parsed.error)}`);
  }

  return parsed.data;
};

const schemasNamed = async (workspace: WorkspaceContext, document: WorkspaceDocument) => {
  const refs = new Set([
    ...(document.objects ?? []).map(({ object }) => object),
    ...(document.fields ?? []).map(({ object }) => object),
    ...(document.views ?? []).map(({ object }) => object),
    ...(document.layouts ?? []).flatMap(({ object }) => (object === undefined ? [] : [object])),
  ]);

  const loaded = await Promise.all(
    [...refs].map(
      async (ref) => [ref, await loadObjectSchema(db, workspace.workspaceId, ref)] as const,
    ),
  );

  return new Map<string, Schema>(loaded);
};

const schemaFor = (schemas: ReadonlyMap<string, Schema>, ref: string) => {
  const schema = schemas.get(ref);

  if (!schema) {
    throw new Error(`The document's object ${ref} wasn't loaded.`);
  }

  return schema;
};

const checkRefs = (schemas: ReadonlyMap<string, Schema>, document: WorkspaceDocument) => {
  for (const entry of document.fields ?? []) {
    const { fields, object } = schemaFor(schemas, entry.object);
    resolveField(object.labelPlural, fields, entry.field);
  }

  for (const entry of document.views ?? []) {
    const { fields, object } = schemaFor(schemas, entry.object);
    viewFromInput(object, fields, entry);
  }

  for (const manifest of document.plugins ?? []) {
    workableManifest(manifest);
  }
};

const setsMoreThan = (keys: readonly string[], named: readonly string[]) =>
  keys.some((key) => !named.includes(key));

const orderWith = (rows: readonly { id: string }[], listed: readonly string[]) => {
  const picked = new Set(listed);
  const queue = [...listed];

  return rows.map((row) => (picked.has(row.id) ? (queue.shift() ?? row.id) : row.id));
};

const applyObjects = async (
  workspace: WorkspaceContext,
  schemas: ReadonlyMap<string, Schema>,
  entries: NonNullable<WorkspaceDocument["objects"]>,
) => {
  const changed = await runInOrder(
    entries.filter((entry) => setsMoreThan(Object.keys(entry), ["object"])),
    async (entry) => {
      const { activityIds } = await updateObject(workspace, entry);

      return activityIds;
    },
  );

  if (entries.length < 2) {
    return changed.flat();
  }

  const all = await db
    .select({ id: objects.id })
    .from(objects)
    .where(eq(objects.workspaceId, workspace.workspaceId))
    .orderBy(asc(objects.position), asc(objects.createdAt));

  const listed = entries.map(({ object }) => schemaFor(schemas, object).object.id);
  const { activityIds } = await reorderObjects(workspace, { objects: orderWith(all, listed) });

  return [...changed.flat(), ...activityIds];
};

const applyFields = async (
  workspace: WorkspaceContext,
  schemas: ReadonlyMap<string, Schema>,
  entries: NonNullable<WorkspaceDocument["fields"]>,
) => {
  const changed = await runInOrder(
    entries.filter((entry) => setsMoreThan(Object.keys(entry), ["field", "object"])),
    async (entry) => {
      const { activityIds } = await updateField(workspace, entry);

      return activityIds;
    },
  );

  const byObject = Map.groupBy(entries, ({ object }) => object);

  const reordered = await runInOrder(
    [...byObject].filter(([, listed]) => listed.length > 1),
    async ([ref, listed]) => {
      const { fields, object } = schemaFor(schemas, ref);
      const ids = listed.map(({ field }) => resolveField(object.labelPlural, fields, field).id);
      const order = orderWith(fields, ids);

      const { activityIds } = await reorderFields(workspace, { fields: order, object: object.id });

      return activityIds;
    },
  );

  return [...changed.flat(), ...reordered.flat()];
};

const applyViews = async (
  workspace: WorkspaceContext,
  entries: NonNullable<WorkspaceDocument["views"]>,
) => {
  const written = await runInOrder(entries, async (entry) => {
    const { object } = await loadObjectSchema(db, workspace.workspaceId, entry.object);

    const [existing] = await db
      .select({ id: views.id })
      .from(views)
      .where(
        and(
          eq(views.workspaceId, workspace.workspaceId),
          eq(views.objectId, object.id),
          eq(views.name, entry.name),
        ),
      )
      .limit(1);

    if (!existing) {
      await createView(workspace, entry);

      return [];
    }

    const { activityIds } = await saveViewForEveryone(workspace, {
      config: entry.config,
      object: object.id,
      options: entry.options,
      reset: true,
      type: entry.type,
      view: existing.id,
    });

    return activityIds;
  });

  return written.flat();
};

const applyPlugins = async (workspace: WorkspaceContext, manifests: readonly JsonObject[]) => {
  const checked = manifests.map((manifest) => workableManifest(manifest));

  const written = await runInOrder(checked, async ({ id, value }) => {
    const { activityIds } = await writeLayers(
      workspace,
      pluginLayerTarget(id),
      ["everyone"],
      (layers) =>
        changeLayer(layers, "everyone", { set: { [WORKSPACE_PLUGIN_LAYER_PATH]: value } }),
    );

    return activityIds;
  });

  return written.flat();
};

const applyLayouts = async (workspace: WorkspaceContext, document: WorkspaceDocument) => {
  const layouts = document.layouts ?? [];
  const shell = layouts.some(({ surface }) => surface === "shell");

  const pages = [
    ...layouts.map((layout) => ({
      sections: layout.sections,
      target: {
        ...(layout.object !== undefined && { object: layout.object }),
        surface: layout.surface,
      } satisfies LayoutTarget,
      theme: layout.surface === "shell" ? document.theme : undefined,
    })),
    ...(shell || document.theme === undefined
      ? []
      : [
          {
            sections: undefined,
            target: { surface: "shell" } satisfies LayoutTarget,
            theme: document.theme,
          },
        ]),
  ];

  const written = await runInOrder(pages, async ({ sections, target, theme }) => {
    const { activityIds } = await replaceEveryoneLayout(workspace, target, { sections, theme });

    return activityIds;
  });

  return written.flat();
};

/**
 * Applies a document for everyone, its slots bound first: object and field settings, views (one
 * of the same name on the same object replaced), plugins (one of the same id replaced), then page
 * arrangements and the theme. Each change is the workspace's own afterwards. `activityIds` undo it
 * all but the views it created, which stay until deleted, as a created view does.
 */
export const installWorkspaceDocument = async (
  workspace: WorkspaceContext,
  input: InstallDocumentInput,
) => {
  const document = await parsedDocument(workspace, input);
  const schemas = await schemasNamed(workspace, document);
  checkRefs(schemas, document);

  const activityIds = [
    ...(await applyObjects(workspace, schemas, document.objects ?? [])),
    ...(await applyFields(workspace, schemas, document.fields ?? [])),
    ...(await applyViews(workspace, document.views ?? [])),
    ...(await applyPlugins(workspace, document.plugins ?? [])),
    ...(await applyLayouts(workspace, document)),
  ];

  return { activityIds };
};
