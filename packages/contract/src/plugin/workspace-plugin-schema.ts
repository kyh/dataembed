import { z } from "zod";

import { scopeSchema } from "../access.ts";
import { activityIdsSchema } from "../activity/activity-schema.ts";
import { iconNameSchema, storedIconSchema } from "../icon.ts";
import type { LayerEntries, Layers } from "../layer/layer-schema.ts";
import { liveMine } from "../layer/layers.ts";
import { templateContributionSchema } from "../layout/layout-schema.ts";
import { utf8Length } from "../text.ts";
import { themeContributionSchema } from "../theme/theme-schema.ts";
import type { JsonObject, JsonValue } from "../value/value-schema.ts";
import { jsonObjectSchema, jsonValueSchema } from "../value/value-schema.ts";
import type { PanelAccessAt } from "./frame-bridge.ts";
import { frameBodySchema, panelCallVerdict } from "./frame-bridge.ts";
import { pluginIdentitySchema, recordPanelDeclarationSchema } from "./manifest-schema.ts";
import type { PlaceId } from "./places.ts";
import { isRecordPlace, placeIdSchema, WHEN_NEEDS_RECORD_PLACE } from "./places.ts";
import { localIdSchema, workspacePluginIdSchema } from "./type-id.ts";
import type { PageIndex, PageParams, SpecHome, UiSpec } from "./ui-spec.ts";
import { pageParamsSchema, uiSpecSchema, validateUiSpec } from "./ui-spec.ts";
import { storedWhenSchema } from "./when.ts";
import type { WorkspaceAction } from "./workspace-action.ts";
import { workspaceActionDiagnostics, workspaceActionSchema } from "./workspace-action.ts";

export const MAX_WORKSPACE_PLUGIN_PANELS = 10;
const MAX_WORKSPACE_PLUGIN_PAGES = 10;
const MAX_WORKSPACE_PLUGIN_THEMES = 5;
export const MAX_WORKSPACE_PLUGIN_INSTRUCTIONS = 2000;
const MAX_WORKSPACE_PLUGIN_TEMPLATES = 5;
const MAX_WORKSPACE_PLUGIN_SKILLS = 10;
const MAX_WORKSPACE_PLUGIN_ACTIONS = 10;
const MAX_WORKSPACE_PLUGIN_PROFILES = 5;
export const MAX_WORKSPACE_SKILL_DESCRIPTION = 280;
export const MAX_WORKSPACE_SKILL_BODY = 8000;
const WORKSPACE_PLUGIN_MAX_BYTES = 512 * 1024;

export const isWorkspacePluginId = (id: string | null) => id?.startsWith("ws-") === true;

const instructionsSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_WORKSPACE_PLUGIN_INSTRUCTIONS)
  .describe(
    "Notes every agent session of whoever sees this plugin gets, as markdown: conventions, what objects mean, how to answer",
  );

export const workspaceSkillSchema = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1)
    .max(MAX_WORKSPACE_SKILL_BODY)
    .describe(
      "Its steps, as markdown: which tools to call in what order, what to check, what to report",
    ),
  description: z
    .string()
    .trim()
    .min(1)
    .max(MAX_WORKSPACE_SKILL_DESCRIPTION)
    .regex(/^[^\n\r]*$/u, "one line, no line breaks")
    .describe("What task it does and when to use it, in one line, as an agent reads it to decide"),
  id: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,47}$/u, "kebab-case, starting with a letter, at most 48 characters")
    .describe("kebab-case: its name to agents, unique among the workspace's skills"),
  scope: scopeSchema
    .default("write")
    .describe("The least scope whose tools its steps call; a credential below it doesn't get it"),
});

export type WorkspaceSkill = z.infer<typeof workspaceSkillSchema>;

export const workspaceProfileSchema = z.strictObject({
  description: z.string().trim().min(1).max(280).optional(),
  id: localIdSchema.describe("Local id; the profile's full id is <pluginId>/<id>"),
  instructions: instructionsSchema
    .optional()
    .describe("Notes a session with this profile gets beside the workspace's, as markdown"),
  mcpServers: z
    .array(z.string().min(1).max(63))
    .max(10)
    .optional()
    .describe(
      "The workspace MCP servers, by name, its copilot sessions use; all of them without one. An automation's own list narrows it further",
    ),
  skills: z
    .array(z.string().min(1).max(64))
    .max(10)
    .optional()
    .describe("Skills, by name, a session with this profile is told to load first"),
  title: z.string().trim().min(1).max(60),
});

export type WorkspaceProfile = z.infer<typeof workspaceProfileSchema>;

const specBodySchema = z.strictObject({
  kind: z.literal("spec"),
  spec: uiSpecSchema.describe("The panel as nodes of the catalog, with the data they show"),
});

const panelBodySchema = z.discriminatedUnion("kind", [specBodySchema, frameBodySchema]);

const workspacePanelSchema = recordPanelDeclarationSchema
  .extend({
    body: panelBodySchema,
    place: placeIdSchema.extract(["home", "sidebar", "record.side", "record.tabs"]),
  })
  .refine((panel) => panel.when === undefined || isRecordPlace(panel.place), {
    message: WHEN_NEEDS_RECORD_PLACE,
    path: ["when"],
  });

const pageShortcut = z
  .enum(["Alt+1", "Alt+2", "Alt+3", "Alt+4", "Alt+5", "Alt+6", "Alt+7", "Alt+8", "Alt+9"])
  .optional()
  .describe("Open a listed page. Conflicting shortcuts stay unbound.");

const workspacePageSchema = z
  .strictObject({
    body: panelBodySchema,
    description: z.string().trim().min(1).max(280).optional(),
    icon: iconNameSchema,
    id: localIdSchema,
    params: pageParamsSchema.optional(),
    shortcut: pageShortcut,
    title: z.string().trim().min(1).max(60),
  })
  .refine((page) => page.shortcut === undefined || isListedPage({ params: page.params ?? {} }), {
    message: "A shortcut needs a page without required params",
    path: ["shortcut"],
  })
  .refine(
    (page) =>
      page.body.kind === "spec" ||
      page.params === undefined ||
      Object.keys(page.params).length === 0,
    { message: "A frame page takes no params: only a spec reads them", path: ["params"] },
  );

export const workspacePluginManifestSchema = pluginIdentitySchema
  .extend({
    id: workspacePluginIdSchema.describe("ws- and kebab-case (ws-pipeline): names it for good"),
    panels: z
      .array(workspacePanelSchema)
      .max(MAX_WORKSPACE_PLUGIN_PANELS)
      .default([])
      .describe(
        'Its sections. Each is placed where default.order puts it (lower first), or only offered in "Add section" without one',
      ),
    pages: z
      .array(workspacePageSchema)
      .max(MAX_WORKSPACE_PLUGIN_PAGES)
      .default([])
      .describe(
        "Its pages, each a whole page of the app with its own URL, listed in the sidebar unless a param is required (those open from a link or a record list's open)",
      ),
    themes: z
      .array(themeContributionSchema)
      .max(MAX_WORKSPACE_PLUGIN_THEMES)
      .default([])
      .describe(
        "Its themes: colors, fonts and sizes, each over the base theme. One applies once a template wears it or a layout's theme op picks it (surface shell)",
      ),
    templates: z
      .array(templateContributionSchema)
      .max(MAX_WORKSPACE_PLUGIN_TEMPLATES)
      .default([])
      .describe(
        "Its templates: a frame, a theme, and the shell and home page as it lays them out, with any panels. A layout's template op picks one (surface shell)",
      ),
    instructions: instructionsSchema.optional(),
    actions: z
      .array(workspaceActionSchema)
      .max(MAX_WORKSPACE_PLUGIN_ACTIONS)
      .default([])
      .describe(
        "Its actions: one call each, with a form for its params, that people run from the command menu, an object's records or a field, and agents with actions_run",
      ),
    profiles: z
      .array(workspaceProfileSchema)
      .max(MAX_WORKSPACE_PLUGIN_PROFILES)
      .default([])
      .describe(
        "Its agent profiles: what a copilot thread, an automation, an MCP connection (/mcp?profile=) or a template picks to tell its agent more. A profile never changes which tools an agent has",
      ),
    skills: z
      .array(workspaceSkillSchema)
      .max(MAX_WORKSPACE_PLUGIN_SKILLS)
      .default([])
      .describe(
        "Its skills: step-by-step procedures for one task each, which every agent session of whoever sees this plugin can load",
      ),
  })
  .superRefine((manifest, context) => {
    if (
      manifest.panels.length === 0 &&
      manifest.pages.length === 0 &&
      manifest.themes.length === 0 &&
      manifest.templates.length === 0 &&
      manifest.instructions === undefined &&
      manifest.skills.length === 0 &&
      manifest.actions.length === 0 &&
      manifest.profiles.length === 0
    ) {
      context.addIssue({
        code: "custom",
        message:
          "A plugin adds at least one panel, page, theme, template, action, skill, profile or instructions",
        path: ["panels"],
      });
    }

    const ids = [
      ...manifest.panels.map(({ id }, index) => ({ id, index, kind: "panels" })),
      ...manifest.pages.map(({ id }, index) => ({ id, index, kind: "pages" })),
      ...manifest.themes.map(({ id }, index) => ({ id, index, kind: "themes" })),
      ...manifest.templates.map(({ id }, index) => ({ id, index, kind: "templates" })),
      ...manifest.actions.map(({ id }, index) => ({ id, index, kind: "actions" })),
      ...manifest.skills.map(({ id }, index) => ({ id, index, kind: "skills" })),
      ...manifest.profiles.map(({ id }, index) => ({ id, index, kind: "profiles" })),
    ];

    for (const [at, { id, index, kind }] of ids.entries()) {
      if (ids.findIndex((entry) => entry.id === id) !== at) {
        context.addIssue({
          code: "custom",
          message: `Ids are unique across panels, pages, themes, templates, actions, skills and profiles: ${id} is used twice`,
          path: [kind, index, "id"],
        });
      }
    }

    if (utf8Length(JSON.stringify(manifest)) > WORKSPACE_PLUGIN_MAX_BYTES) {
      context.addIssue({
        code: "custom",
        message: `At most ${WORKSPACE_PLUGIN_MAX_BYTES / 1024} KB as JSON`,
      });
    }
  });

type WorkspacePluginManifest = z.infer<typeof workspacePluginManifestSchema>;

const storedBodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("spec"), spec: jsonValueSchema }),
  z.object({ calls: z.array(z.string()), html: z.string(), kind: z.literal("frame") }),
]);

const panelDeclarationFields = {
  default: z.object({ order: z.number().int() }).optional(),
  description: z.string().optional(),
  icon: iconNameSchema,
  id: z.string(),
  place: placeIdSchema,
  title: z.string(),
  when: storedWhenSchema.optional(),
};

export const storedPanelSchema = z.object({
  ...panelDeclarationFields,
  body: storedBodySchema,
  icon: storedIconSchema,
});

export type StoredPanel = z.infer<typeof storedPanelSchema>;

const pageDeclarationFields = {
  shortcut: pageShortcut,
  description: z.string().optional(),
  icon: storedIconSchema,
  id: z.string(),
  params: z
    .record(z.string(), z.object({ description: z.string(), optional: z.boolean().optional() }))
    .default({}),
  title: z.string(),
};

export const storedPageSchema = z.object({ ...pageDeclarationFields, body: storedBodySchema });

export type StoredPage = z.infer<typeof storedPageSchema>;

const pageSummarySchema = z.object({
  ...pageDeclarationFields,
  body: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("spec") }),
    z.object({ calls: z.array(z.string()), kind: z.literal("frame") }),
  ]),
});

/** Whether the sidebar lists it: a page that needs a param opens only from a link to it. */
export const isListedPage = (page: { params: PageParams }) =>
  Object.values(page.params).every((param) => param.optional === true);

const panelSummarySchema = z.object({
  ...panelDeclarationFields,
  body: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("spec") }),
    z.object({ calls: z.array(z.string()), kind: z.literal("frame") }),
  ]),
});

const manifestSummarySchema = z.object({
  name: z.string(),
  templates: z.array(z.object({ id: z.string(), title: z.string() })).default([]),
  themes: z.array(z.object({ id: z.string(), title: z.string() })).default([]),
  panels: z.array(
    z
      .object({
        body: z.object({ kind: z.string() }),
        id: z.string(),
        place: z.string(),
        title: z.string(),
      })
      .transform(({ body, ...panel }) => ({ ...panel, kind: body.kind })),
  ),
});

/** Without bodies: frames' HTML can run to hundreds of KB. Null for one that doesn't parse. */
export const manifestSummaryOf = (manifest: JsonValue) =>
  manifestSummarySchema.safeParse(manifest).data ?? null;

export const WORKSPACE_PLUGIN_LAYER_PATH = "manifest";

const namedSchema = z.object({ name: z.string() });

/** The name before the change when a reset dropped it; null once the log cleared both. */
export const changedPluginName = (change: { after: LayerEntries; before: LayerEntries }) => {
  const names = [change.after, change.before].flatMap((entries) => {
    const entry = entries[WORKSPACE_PLUGIN_LAYER_PATH];

    return [entry?.value, entry?.base].flatMap(
      (manifest) => namedSchema.safeParse(manifest).data?.name ?? [],
    );
  });

  return names[0] ?? null;
};

const workspacePluginVersionSchema = z
  .enum(["built_in", "everyone", "mine", "mine_over_everyone"])
  .describe(
    "Which version the reader sees: built in, the same everywhere; everyone's; their own, which only they have; or their own over everyone's, which everyone else still sees",
  );

export type WorkspacePluginVersion = z.infer<typeof workspacePluginVersionSchema>;

export interface ShownWorkspacePlugin {
  manifest: JsonValue;
  version: WorkspacePluginVersion;
}

/**
 * Derived, never stored: a Just-me entry set over an Everyone value that has changed since is
 * stale, so it shows nothing and counts for nothing.
 */
export const shownWorkspacePlugin = (layers: Layers) => {
  const mine = liveMine(layers)[WORKSPACE_PLUGIN_LAYER_PATH];
  const everyones = layers.everyone[WORKSPACE_PLUGIN_LAYER_PATH];

  if (mine !== undefined) {
    return {
      manifest: mine.value,
      version: everyones === undefined ? "mine" : "mine_over_everyone",
    } satisfies ShownWorkspacePlugin | null;
  }

  return (
    everyones === undefined ? null : { manifest: everyones.value, version: "everyone" }
  ) satisfies ShownWorkspacePlugin | null;
};

const diagnosticSchema = z.object({
  message: z.string(),
  path: z.string().describe("Where in the manifest: panels[0].body.spec.data.deals.procedure"),
});

export type WorkspacePluginDiagnostic = z.infer<typeof diagnosticSchema>;

export const workspacePluginSummarySchema = z.object({
  description: z.string(),
  icon: iconNameSchema,
  id: z.string(),
  name: z.string(),
  origin: z.literal("workspace"),
  pages: z.array(pageSummarySchema),
  panels: z.array(panelSummarySchema),
  actions: z.array(workspaceActionSchema),
  instructions: z.string().nullable(),
  profiles: z.array(workspaceProfileSchema),
  skills: z.array(workspaceSkillSchema.omit({ body: true })),
  templates: z.array(templateContributionSchema),
  themes: z.array(themeContributionSchema),
  updatedAt: z.string(),
  version: workspacePluginVersionSchema,
});

export type WorkspacePluginSummary = z.infer<typeof workspacePluginSummarySchema>;

export const writtenPluginSchema = z.object({
  activityIds: activityIdsSchema,
  plugin: workspacePluginSummarySchema,
});

export const workspacePluginResetSchema = z.discriminatedUnion("kind", [
  z.object({ activityIds: activityIdsSchema, kind: z.literal("removed") }),
  z.object({
    activityIds: activityIdsSchema,
    kind: z.literal("reverted"),
    plugin: workspacePluginSummarySchema.describe(
      "Everyone's version, which the person sees again",
    ),
  }),
]);

export type WorkspacePluginReset = z.infer<typeof workspacePluginResetSchema>;

export const workspacePluginDetailSchema = workspacePluginSummarySchema.extend({
  diagnostics: z.array(diagnosticSchema),
  pages: z.array(storedPageSchema),
  panels: z.array(storedPanelSchema),
  skills: z.array(workspaceSkillSchema),
});

export type WorkspacePluginDetail = z.infer<typeof workspacePluginDetailSchema>;

/**
 * Plain JSON, parsed by the server: the spec catalog's schema is an agent's to read once
 * (`plugins.manifestSchema`), not in every tool list.
 */
export const workspacePluginManifestInput = z.object({
  manifest: jsonObjectSchema.describe(
    "The whole plugin, as plugins_manifest_schema gives its schema: identity, and panels with their bodies",
  ),
});

export const previewPluginInput = workspacePluginManifestInput.extend({
  bindings: z.record(z.string(), z.string().trim().min(1).max(200)).optional(),
});

export const workspacePluginRefInput = z.object({
  pluginId: workspacePluginIdSchema.describe(
    "A workspace plugin's id (ws-…), as plugins_list or plugins_create gives it",
  ),
});

type CheckedBody =
  | { kind: "spec"; spec: JsonValue | UiSpec }
  | { calls: readonly string[]; html: string; kind: "frame" };

interface CheckedPanel {
  body: CheckedBody;
  place: PlaceId;
}

interface CheckedPage {
  body: CheckedBody;
  id: string;
  params?: PageParams;
}

const frameDiagnostics = (calls: readonly string[], at: string, accessAt: PanelAccessAt) =>
  calls.flatMap((name, index) => {
    const verdict = panelCallVerdict(name, accessAt);

    return verdict.allowed ? [] : [{ message: verdict.reason, path: `${at}.calls[${index}]` }];
  });

const pathText = (at: string, path: readonly PropertyKey[]) => {
  const steps = path.map((key) => (Number.isInteger(key) ? `[${String(key)}]` : `.${String(key)}`));

  return `${at}${steps.join("")}`.replace(/^\./u, "");
};

const issueDiagnostics = (error: z.ZodError, at: string) =>
  error.issues.map((issue) => ({ message: issue.message, path: pathText(at, issue.path) }));

const specDiagnostics = (
  spec: JsonValue | UiSpec,
  home: SpecHome,
  pages: PageIndex,
  at: string,
  accessAt: PanelAccessAt,
) => {
  const parsed = uiSpecSchema.safeParse(spec);

  return (
    parsed.success
      ? validateUiSpec(parsed.data, accessAt, home, pages).map(({ message, path }) => ({
          message,
          path: `${at}.${path}`,
        }))
      : issueDiagnostics(parsed.error, at)
  ) satisfies WorkspacePluginDiagnostic[];
};

const bodyDiagnostics = (
  body: CheckedBody,
  home: SpecHome,
  pages: PageIndex,
  at: string,
  accessAt: PanelAccessAt,
) =>
  body.kind === "spec"
    ? specDiagnostics(body.spec, home, pages, `${at}.spec`, accessAt)
    : frameDiagnostics(body.calls, at, accessAt);

export const pageIndexOf = (pages: readonly CheckedPage[]) =>
  new Map(pages.map(({ id, params }) => [id, { params: params ?? {} }])) satisfies PageIndex;

/** Each spec parses again: one stored by an older version may not. */
export const workspacePluginDiagnostics = (
  manifest: {
    actions?: readonly Pick<WorkspaceAction, "call" | "params" | "target">[];
    pages: readonly CheckedPage[];
    panels: readonly CheckedPanel[];
  },
  accessAt: PanelAccessAt,
) => {
  const pages = pageIndexOf(manifest.pages);

  return [
    ...(manifest.actions ?? []).flatMap((action, index) =>
      workspaceActionDiagnostics(action, `actions[${index}]`, accessAt),
    ),
    ...manifest.panels.flatMap(({ body, place }, index) =>
      bodyDiagnostics(body, place, pages, `panels[${index}].body`, accessAt),
    ),
    ...manifest.pages.flatMap(({ body, params }, index) =>
      bodyDiagnostics(
        body,
        { page: { params: params ?? {} } },
        pages,
        `pages[${index}].body`,
        accessAt,
      ),
    ),
  ];
};

type CheckedManifest =
  | { diagnostics: WorkspacePluginDiagnostic[]; ok: false }
  | { manifest: WorkspacePluginManifest; ok: true };

/** Whether a manifest as written works: it parses, then each panel's spec and calls are checked. */
export const checkWorkspacePluginManifest = (value: JsonValue, accessAt: PanelAccessAt) => {
  const parsed = workspacePluginManifestSchema.safeParse(value);

  if (!parsed.success) {
    const diagnostics = issueDiagnostics(parsed.error, "").map(({ message, path }) => ({
      message,
      path: path === "" ? "manifest" : path,
    }));

    return { diagnostics, ok: false } satisfies CheckedManifest;
  }

  const diagnostics = workspacePluginDiagnostics(parsed.data, accessAt);

  return (
    diagnostics.length === 0 ? { manifest: parsed.data, ok: true } : { diagnostics, ok: false }
  ) satisfies CheckedManifest;
};

/** The first of `<id>-copy`, `<id>-copy-2`, … that no plugin here has. */
export const freeCopyIdOf = (pluginId: string, taken: ReadonlySet<string>) => {
  const base = `${pluginId.slice(0, 50)}-copy`;
  const candidates = [base, ...Array.from({ length: 98 }, (_, index) => `${base}-${index + 2}`)];

  return candidates.find((candidate) => !taken.has(candidate)) ?? `${base}-${taken.size + 2}`;
};

/**
 * What Duplicate creates: the plugin's manifest under another id and name, each reference its
 * templates and themes make to its own contributions moved to the copy's.
 */
export const workspacePluginCopyOf = (
  plugin: Pick<
    WorkspacePluginDetail,
    | "actions"
    | "description"
    | "icon"
    | "id"
    | "instructions"
    | "name"
    | "pages"
    | "panels"
    | "profiles"
    | "skills"
    | "templates"
    | "themes"
  >,
  copy: { id: string; name: string },
) => {
  const own = JSON.stringify({
    actions: plugin.actions,
    pages: plugin.pages,
    panels: plugin.panels,
    profiles: plugin.profiles,
    skills: plugin.skills,
    templates: plugin.templates,
    themes: plugin.themes,
  }).replaceAll(`"${plugin.id}/`, `"${copy.id}/`);

  const manifest: JsonObject = {
    ...jsonObjectSchema.parse(JSON.parse(own)),
    description: plugin.description,
    icon: plugin.icon,
    id: copy.id,
    name: copy.name,
  };

  if (plugin.instructions !== null) {
    manifest.instructions = plugin.instructions;
  }

  return manifest;
};
