// Stored as a layer of target `plugin` whose one path is the manifest: Just me while its author
// tries it, Everyone once an admin saves it for everyone.
import { z } from "zod";

import { activityIdsSchema } from "../activity/activity-schema";
import type { JsonValue } from "../crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "../crm/value-schema";
import { iconNameSchema } from "../icon";
import type { LayerFields, Layers } from "../layer/layer-schema";
import { liveMine } from "../layer/layers";
import type { PanelAccessAt } from "./frame-bridge";
import { frameBodySchema, frameCallProblem } from "./frame-bridge";
import { pluginIdentitySchema, recordPanelDeclarationSchema } from "./manifest-schema";
import type { SlotId } from "./slots";
import { isRecordSlot, slotIdSchema, WHEN_NEEDS_RECORD_SLOT } from "./slots";
import { workspacePluginIdSchema } from "./type-id";
import type { UiSpec } from "./ui-spec";
import { uiSpecSchema, validateUiSpec } from "./ui-spec";
import { contributionWhenSchema } from "./when";

export const MAX_WORKSPACE_PLUGIN_PANELS = 10;
export const WORKSPACE_PLUGIN_MAX_BYTES = 512 * 1024;

export const isWorkspacePluginId = (id: string | null) => id?.startsWith("ws-") === true;

const specBodySchema = z.strictObject({
  kind: z.literal("spec"),
  spec: uiSpecSchema.describe("The panel as nodes of the catalog, with the data they show"),
});

export const panelBodySchema = z.discriminatedUnion("kind", [specBodySchema, frameBodySchema]);

/** One object, not a union by slot, so agents read its schema once. */
const workspacePanelSchema = recordPanelDeclarationSchema
  .extend({
    body: panelBodySchema,
    slot: slotIdSchema.extract(["home.main", "shell.sidebar", "record.aside", "record.tabs"]),
  })
  .refine((panel) => panel.when === undefined || isRecordSlot(panel.slot), {
    message: WHEN_NEEDS_RECORD_SLOT,
    path: ["when"],
  });
export type WorkspacePanel = z.infer<typeof workspacePanelSchema>;

const byteLength = (text: string) => new TextEncoder().encode(text).length;

export const workspacePluginManifestSchema = pluginIdentitySchema
  .extend({
    id: workspacePluginIdSchema.describe("ws- and kebab-case (ws-pipeline): names it for good"),
    panels: z
      .array(workspacePanelSchema)
      .min(1)
      .max(MAX_WORKSPACE_PLUGIN_PANELS)
      .describe(
        'Its sections. Each is placed where default.order puts it (lower first), or only offered in "Add section" without one',
      ),
  })
  .superRefine((manifest, context) => {
    const ids = manifest.panels.map((panel) => panel.id);
    for (const [index, id] of ids.entries()) {
      if (ids.indexOf(id) !== index) {
        context.addIssue({
          code: "custom",
          message: `Panel ids are unique: ${id} is used twice`,
          path: ["panels", index, "id"],
        });
      }
    }
    if (byteLength(JSON.stringify(manifest)) > WORKSPACE_PLUGIN_MAX_BYTES) {
      context.addIssue({
        code: "custom",
        message: `At most ${WORKSPACE_PLUGIN_MAX_BYTES / 1024} KB as JSON`,
      });
    }
  });
export type WorkspacePluginManifest = z.infer<typeof workspacePluginManifestSchema>;

/** A spec is parsed where it renders, so one stored by an older version still shows. */
const storedBodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("spec"), spec: jsonValueSchema }),
  z.object({ calls: z.array(z.string()), html: z.string(), kind: z.literal("frame") }),
]);

const panelInfoFields = {
  default: z.object({ order: z.number().int() }).optional(),
  description: z.string().optional(),
  icon: iconNameSchema,
  id: z.string(),
  slot: slotIdSchema,
  title: z.string(),
  when: contributionWhenSchema.optional(),
};

export const storedPanelSchema = z.object({ ...panelInfoFields, body: storedBodySchema });
export type StoredPanel = z.infer<typeof storedPanelSchema>;

const panelInfoSchema = z.object({
  ...panelInfoFields,
  body: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("spec") }),
    z.object({ calls: z.array(z.string()), kind: z.literal("frame") }),
  ]),
});

const manifestSummarySchema = z.object({
  name: z.string(),
  panels: z.array(
    z
      .object({
        body: z.object({ kind: z.string() }),
        id: z.string(),
        slot: z.string(),
        title: z.string(),
      })
      .transform(({ body, ...panel }) => ({ ...panel, kind: body.kind })),
  ),
});

/** Without bodies: frames' HTML can run to hundreds of KB. Null for one that doesn't parse. */
export const manifestSummaryOf = (manifest: JsonValue): JsonValue =>
  manifestSummarySchema.safeParse(manifest).data ?? null;

export const WORKSPACE_PLUGIN_LAYER_PATH = "manifest";

const namedSchema = z.object({ name: z.string() });

/** The name before the change when a reset dropped it; null once the log cleared both. */
export const changedPluginName = (change: { after: LayerFields; before: LayerFields }) => {
  const names = [change.after, change.before].flatMap((fields) => {
    const entry = fields[WORKSPACE_PLUGIN_LAYER_PATH];
    return [entry?.value, entry?.base].flatMap(
      (manifest) => namedSchema.safeParse(manifest).data?.name ?? [],
    );
  });
  return names[0] ?? null;
};

export const workspacePluginVersionSchema = z
  .enum(["everyone", "mine", "mine_over_everyone"])
  .describe(
    "Which version the reader sees: everyone's; their own, which only they have; or their own over everyone's, which everyone else still sees",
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
export const shownWorkspacePlugin = (layers: Layers): ShownWorkspacePlugin | null => {
  const mine = liveMine(layers)[WORKSPACE_PLUGIN_LAYER_PATH];
  const everyones = layers.everyone[WORKSPACE_PLUGIN_LAYER_PATH];
  if (mine !== undefined) {
    return {
      manifest: mine.value,
      version: everyones === undefined ? "mine" : "mine_over_everyone",
    };
  }
  return everyones === undefined ? null : { manifest: everyones.value, version: "everyone" };
};

const diagnosticSchema = z.object({
  message: z.string(),
  path: z.string().describe("Where in the manifest: panels[0].body.spec.data.deals.procedure"),
});
export type WorkspacePluginDiagnostic = z.infer<typeof diagnosticSchema>;

export const workspacePluginInfoSchema = z.object({
  description: z.string(),
  icon: iconNameSchema,
  id: z.string(),
  name: z.string(),
  origin: z.literal("workspace"),
  panels: z.array(panelInfoSchema),
  updatedAt: z.string(),
  version: workspacePluginVersionSchema,
});
export type WorkspacePluginInfo = z.infer<typeof workspacePluginInfoSchema>;

export const writtenPluginSchema = z.object({
  activityIds: activityIdsSchema,
  plugin: workspacePluginInfoSchema,
});
export type WrittenPlugin = z.infer<typeof writtenPluginSchema>;

export const workspacePluginResetSchema = z.discriminatedUnion("kind", [
  z.object({ activityIds: activityIdsSchema, kind: z.literal("removed") }),
  z.object({
    activityIds: activityIdsSchema,
    kind: z.literal("reverted"),
    plugin: workspacePluginInfoSchema.describe("Everyone's version, which the person sees again"),
  }),
]);
export type WorkspacePluginReset = z.infer<typeof workspacePluginResetSchema>;

export const workspacePluginDetailSchema = workspacePluginInfoSchema.extend({
  diagnostics: z.array(diagnosticSchema),
  panels: z.array(storedPanelSchema),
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

export const workspacePluginRefInput = z.object({ pluginId: workspacePluginIdSchema });

interface CheckedPanel<Spec> {
  body: { kind: "spec"; spec: Spec } | { calls: readonly string[]; html: string; kind: "frame" };
  slot: SlotId;
}

const frameDiagnostics = (calls: readonly string[], at: string, accessAt: PanelAccessAt) =>
  calls.flatMap((name, index) => {
    const problem = frameCallProblem(name, accessAt);
    return problem === null ? [] : [{ message: problem, path: `${at}.calls[${index}]` }];
  });

const pathText = (at: string, path: readonly PropertyKey[]) => {
  const steps = path.map((key) => (Number.isInteger(key) ? `[${String(key)}]` : `.${String(key)}`));
  return `${at}${steps.join("")}`.replace(/^\./u, "");
};

const issueDiagnostics = (error: z.ZodError, at: string): WorkspacePluginDiagnostic[] =>
  error.issues.map((issue) => ({ message: issue.message, path: pathText(at, issue.path) }));

const specDiagnostics = (spec: UiSpec, slot: SlotId, at: string, accessAt: PanelAccessAt) =>
  validateUiSpec(spec, accessAt, slot).map(({ message, path }) => ({
    message,
    path: `${at}.${path}`,
  }));

const storedSpecDiagnostics = (
  spec: JsonValue,
  slot: SlotId,
  at: string,
  accessAt: PanelAccessAt,
): WorkspacePluginDiagnostic[] => {
  const parsed = uiSpecSchema.safeParse(spec);
  return parsed.success
    ? specDiagnostics(parsed.data, slot, at, accessAt)
    : issueDiagnostics(parsed.error, at);
};

const panelDiagnostics = <Spec>(
  panels: readonly CheckedPanel<Spec>[],
  checkSpec: (spec: Spec, slot: SlotId, at: string) => WorkspacePluginDiagnostic[],
  accessAt: PanelAccessAt,
): WorkspacePluginDiagnostic[] =>
  panels.flatMap(({ body, slot }, index) => {
    const at = `panels[${index}].body`;
    return body.kind === "spec"
      ? checkSpec(body.spec, slot, `${at}.spec`)
      : frameDiagnostics(body.calls, at, accessAt);
  });

/** A stored manifest's: its specs parse again, since one stored by an older version may not. */
export const workspacePluginDiagnostics = (
  panels: readonly CheckedPanel<JsonValue>[],
  accessAt: PanelAccessAt,
): WorkspacePluginDiagnostic[] =>
  panelDiagnostics(
    panels,
    (spec, slot, at) => storedSpecDiagnostics(spec, slot, at, accessAt),
    accessAt,
  );

export type CheckedManifest =
  | { diagnostics: WorkspacePluginDiagnostic[]; ok: false }
  | { manifest: WorkspacePluginManifest; ok: true };

/** Whether a manifest as written works: parsed once, then what each panel calls is checked. */
export const checkWorkspacePluginManifest = (
  value: JsonValue,
  accessAt: PanelAccessAt,
): CheckedManifest => {
  const parsed = workspacePluginManifestSchema.safeParse(value);
  if (!parsed.success) {
    const diagnostics = issueDiagnostics(parsed.error, "").map(({ message, path }) => ({
      message,
      path: path === "" ? "manifest" : path,
    }));
    return { diagnostics, ok: false };
  }
  const diagnostics = panelDiagnostics(
    parsed.data.panels,
    (spec, slot, at) => specDiagnostics(spec, slot, at, accessAt),
    accessAt,
  );
  return diagnostics.length === 0
    ? { manifest: parsed.data, ok: true }
    : { diagnostics, ok: false };
};
