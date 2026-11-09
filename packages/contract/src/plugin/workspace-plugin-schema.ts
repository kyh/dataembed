/**
 * Workspace plugins: plugins a workspace makes (an agent builds one over MCP) rather than ships.
 * One is a manifest, its identity and panels, each panel a spec (`./ui-spec`) or a frame
 * (`./frame-bridge`) in an additive slot. It is stored as a layer of target `plugin` whose one path
 * is the manifest (`../layer`): Just me while its author tries it, Everyone once an admin saves it
 * for everyone, and a member's own version over Everyone's until they reset it. Client-safe.
 */
import { z } from "zod";

import type { ProcedurePath } from "../agent-catalog";
import type { JsonValue } from "../crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "../crm/value-schema";
import { iconNameSchema } from "../icon";
import type { LayerFields } from "../layer/layer-schema";
import { audienceSchema } from "../layer/layer-schema";
import type { FrameCallAccess } from "./frame-bridge";
import { frameBodySchema, frameCallProblem } from "./frame-bridge";
import {
  pluginIdentitySchema,
  recordPanelDeclarationSchema,
  recordSlotIdSchema,
} from "./manifest-schema";
import type { SlotId } from "./slots";
import { slotIdSchema } from "./slots";
import { workspacePluginIdSchema } from "./type-id";
import { uiSpecSchema, validateUiSpec } from "./ui-spec";
import { contributionWhenSchema } from "./when";

export const MAX_WORKSPACE_PLUGIN_PANELS = 10;
/** The manifest as JSON: its frames' HTML (each up to 256 KB) included. */
export const WORKSPACE_PLUGIN_MAX_BYTES = 512 * 1024;

/** Whether a plugin id is a workspace plugin's (`ws-…`), not a bundled one's. */
export const isWorkspacePluginId = (id: string | null) => id?.startsWith("ws-") === true;

const specBodySchema = z.strictObject({
  kind: z.literal("spec"),
  spec: uiSpecSchema.describe("The panel as nodes of the catalog, with the data they show"),
});

/** What a panel shows: a spec the app renders (prefer it), or a frame's own HTML. */
export const panelBodySchema = z.discriminatedUnion("kind", [specBodySchema, frameBodySchema]);
export type PanelBody = z.infer<typeof panelBodySchema>;

/**
 * A workspace plugin's panel: a declaration and its body. One object, not the declarations' union
 * by slot, so agents read its schema once. The side panel shows one section at a time, the
 * copilot's: a workspace plugin only adds sections.
 */
const workspacePanelSchema = recordPanelDeclarationSchema
  .extend({
    body: panelBodySchema,
    slot: slotIdSchema.extract(["home.main", "shell.sidebar", "record.aside", "record.tabs"]),
  })
  .refine((panel) => panel.when === undefined || recordSlotIdSchema.safeParse(panel.slot).success, {
    message: "Only a record page's panels (record.aside, record.tabs) take a when",
    path: ["when"],
  });
export type WorkspacePanel = z.infer<typeof workspacePanelSchema>;

const byteLength = (text: string) => new TextEncoder().encode(text).length;

/** A workspace plugin as an agent writes it: who it is, and its panels with their bodies. */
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

/** A body as stored and read back: a spec is parsed where it renders, so one out of date shows. */
const storedBodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("spec"), spec: jsonValueSchema }),
  z.object({ calls: z.array(z.string()), html: z.string(), kind: z.literal("frame") }),
]);
export type StoredPanelBody = z.infer<typeof storedBodySchema>;

const panelInfoFields = {
  default: z.object({ order: z.number().int() }).optional(),
  description: z.string().optional(),
  icon: iconNameSchema,
  id: z.string(),
  slot: slotIdSchema,
  title: z.string(),
  when: contributionWhenSchema.optional(),
};

/** A panel as stored: its declaration and its body. */
export const storedPanelSchema = z.object({ ...panelInfoFields, body: storedBodySchema });
export type StoredPanel = z.infer<typeof storedPanelSchema>;

/** A panel as listed: its declaration, and what its body is without its content. */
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

/**
 * A stored manifest as the activity log shows it: its name and its panels without their bodies,
 * whose frames' HTML can run to hundreds of KB. Null for one that doesn't parse.
 */
export const manifestSummaryOf = (manifest: JsonValue): JsonValue =>
  manifestSummarySchema.safeParse(manifest).data ?? null;

/** The one path of a workspace plugin's layer: its manifest. */
export const WORKSPACE_PLUGIN_LAYER_PATH = "manifest";

const namedSchema = z.object({ name: z.string() });

/**
 * The name a change to a workspace plugin's layer goes by: its manifest's after the change, else
 * before it (a reset that dropped it); null once the log cleared them.
 */
export const changedPluginName = (change: { after: LayerFields; before: LayerFields }) => {
  const names = [change.after, change.before].flatMap((fields) => {
    const entry = fields[WORKSPACE_PLUGIN_LAYER_PATH];
    return [entry?.value, entry?.base].flatMap(
      (manifest) => namedSchema.safeParse(manifest).data?.name ?? [],
    );
  });
  return names[0] ?? null;
};

const diagnosticSchema = z.object({
  message: z.string(),
  path: z.string().describe("Where in the manifest: panels[0].body.spec.data.deals.procedure"),
});
export type WorkspacePluginDiagnostic = z.infer<typeof diagnosticSchema>;

/** A workspace plugin as the person reading it sees it: their own version, else everyone's. */
export const workspacePluginInfoSchema = z.object({
  audience: audienceSchema.describe(
    "Whose version this is: everyone's, or the reader's own (Just me), which only they see",
  ),
  description: z.string(),
  icon: iconNameSchema,
  id: z.string(),
  name: z.string(),
  origin: z.literal("workspace"),
  /** The reader's own version, over one everyone has: a reset puts everyone's back. */
  overridesEveryone: z.boolean(),
  panels: z.array(panelInfoSchema),
  updatedAt: z.string(),
});
export type WorkspacePluginInfo = z.infer<typeof workspacePluginInfoSchema>;

/** One plugin read in full: its panels' bodies, and what of them doesn't hold now. */
export const workspacePluginDetailSchema = workspacePluginInfoSchema.extend({
  diagnostics: z.array(diagnosticSchema),
  panels: z.array(storedPanelSchema),
});
export type WorkspacePluginDetail = z.infer<typeof workspacePluginDetailSchema>;

/**
 * A manifest as plugins_create and plugins_update take it: plain JSON, parsed by the server
 * (`parseWorkspacePluginManifest`). Its schema, the spec catalog's, is an agent's to read once
 * (plugins.manifestSchema), not in every tool list.
 */
export const workspacePluginManifestInput = z.object({
  manifest: jsonObjectSchema.describe(
    "The whole plugin, as plugins_manifest_schema gives its schema: identity, and panels with their bodies",
  ),
});
export type WorkspacePluginManifestInput = z.infer<typeof workspacePluginManifestInput>;

export const workspacePluginRefInput = z.object({ pluginId: workspacePluginIdSchema });

type AccessAt = (path: ProcedurePath) => FrameCallAccess | undefined;

/** A panel as checking it reads it: its slot, and its body as stored. */
interface CheckedPanel {
  body: StoredPanelBody;
  slot: SlotId;
}

/** What a frame's declared calls get wrong: each one a frame may never make. */
const frameDiagnostics = (calls: readonly string[], at: string, accessAt: AccessAt) =>
  calls.flatMap((name, index) => {
    const problem = frameCallProblem(name, accessAt);
    return problem === null ? [] : [{ message: problem, path: `${at}.calls[${index}]` }];
  });

/** A place in a manifest as diagnostics name it: `panels[0].body.spec.root`. */
const pathText = (at: string, path: readonly PropertyKey[]) => {
  const steps = path.map((key) => (Number.isInteger(key) ? `[${String(key)}]` : `.${String(key)}`));
  return `${at}${steps.join("")}`.replace(/^\./u, "");
};

/** A failed parse's issues, each where it is under `at`. */
const issueDiagnostics = (error: z.ZodError, at: string): WorkspacePluginDiagnostic[] =>
  error.issues.map((issue) => ({ message: issue.message, path: pathText(at, issue.path) }));

/**
 * A manifest an agent sent as plain JSON, parsed: its shape's problems as
 * diagnostics otherwise, each where it is.
 */
export const parseWorkspacePluginManifest = (
  value: JsonValue,
):
  | { diagnostics: WorkspacePluginDiagnostic[]; ok: false }
  | { manifest: WorkspacePluginManifest; ok: true } => {
  const parsed = workspacePluginManifestSchema.safeParse(value);
  if (parsed.success) {
    return { manifest: parsed.data, ok: true };
  }
  const diagnostics = issueDiagnostics(parsed.error, "").map(({ message, path }) => ({
    message,
    path: path === "" ? "manifest" : path,
  }));
  return { diagnostics, ok: false };
};

/** What a spec gets wrong: where it doesn't parse (stored by another version), else `validateUiSpec`'s. */
const specDiagnostics = (
  spec: JsonValue,
  slot: SlotId,
  at: string,
  accessAt: AccessAt,
): WorkspacePluginDiagnostic[] => {
  const parsed = uiSpecSchema.safeParse(spec);
  if (!parsed.success) {
    return issueDiagnostics(parsed.error, at);
  }
  return validateUiSpec(parsed.data, accessAt, slot).map(({ message, path }) => ({
    message,
    path: `${at}.${path}`,
  }));
};

/**
 * What a manifest gets wrong beyond its shape, panel by panel: a spec's bindings and buttons
 * (`validateUiSpec`) and a frame's declared calls (`frameCallProblem`). Empty when every panel
 * can do what it says; each message says what to change.
 */
export const workspacePluginDiagnostics = (
  panels: readonly CheckedPanel[],
  accessAt: AccessAt,
): WorkspacePluginDiagnostic[] =>
  panels.flatMap(({ body, slot }, index) => {
    const at = `panels[${index}].body`;
    return body.kind === "spec"
      ? specDiagnostics(body.spec, slot, `${at}.spec`, accessAt)
      : frameDiagnostics(body.calls, at, accessAt);
  });
