/**
 * Plugin manifests (v2): client-safe data every surface reads — the settings form, the plugins
 * page, readiness checks, the server registry, the app's bindings. A plugin's `src/manifest.ts`
 * exports one as `manifest`; its server and app entries pass it to `definePluginServer` /
 * `definePluginApp`, whose types require a binding for exactly the ids it declares.
 *
 * What it adds is declared as data (`contributes`): field types, view types, panels, data-source
 * kinds and templates, so the server and agents resolve them without running UI code.
 */
import { z } from "zod";

import type { DataSourceKindDeclaration } from "@repo/contract/data-source/kind";
import type { IconName } from "@repo/contract/icon";
import type { PluginCategory } from "@repo/contract/plugin/plugin-schema";
import type { ContributionKind, PluginTier, TypeKind } from "@repo/contract/plugin/type-id";
import { CONTRIBUTION_KINDS, localIdSchema, pluginIdSchema } from "@repo/contract/plugin/type-id";
import type { ContributionWhen } from "@repo/contract/plugin/when";

import type { FieldTypeContribution } from "./contributions/field-types";
import type { PanelContribution } from "./contributions/panels";
import type { TemplateContribution } from "./contributions/templates";
import type { ViewTypeContribution } from "./contributions/view-types";
import { PluginLoadError } from "./errors";

export interface SecretDescriptor {
  description?: string;
  /**
   * Deployment-wide fallback: when the workspace stores no value, the runtime reads this
   * environment variable. Lets a self-hoster configure a key once for every workspace.
   */
  env?: string;
  label: string;
}

/** What a plugin adds, by kind; each kind's local ids are unique within the plugin. */
export interface Contributes {
  dataSourceKinds?: readonly DataSourceKindDeclaration[];
  fieldTypes?: readonly FieldTypeContribution[];
  panels?: readonly PanelContribution[];
  templates?: readonly TemplateContribution[];
  viewTypes?: readonly ViewTypeContribution[];
}

type Secrets = Readonly<Record<string, SecretDescriptor>>;

export interface PluginManifest<
  S extends z.ZodObject = z.ZodObject,
  C extends Contributes = Contributes,
  K extends Secrets = Secrets,
> {
  category: PluginCategory;
  contributes: C;
  description: string;
  icon: IconName;
  /** Kebab-case, unique. Namespaces the plugin's contributions, actions, jobs, kv and settings. */
  id: string;
  name: string;
  /** Reports needs_configuration while the workspace's AI isn't ready. */
  requiresAi?: boolean;
  /** Needs at least one of these secrets (stored or env fallback); names only declared ones (typed). */
  requiresAnySecret?: readonly string[];
  secrets: K;
  /** Workspace settings: every key defaulted or optional; `.meta({ title, description, examples })`. */
  settings: S;
  /** core: always on, listed as built in; default: on until an admin turns it off. */
  tier: PluginTier;
}

/**
 * What `definePluginManifest` takes: the manifest, with no contributions, secrets or settings
 * when none are given. `requiresAnySecret` is checked here against the declared secrets (on the
 * manifest itself it is a plain list, so every manifest is a `PluginManifest`).
 */
type ManifestInput<S extends z.ZodObject, C extends Contributes, K extends Secrets> = Omit<
  PluginManifest<S, C, K>,
  "contributes" | "requiresAnySecret" | "secrets" | "settings"
> & {
  contributes?: C;
  requiresAnySecret?: readonly (keyof K & string)[];
  secrets?: K;
  settings?: S;
};

/** Each kind's declarations, as the id checks read them. */
const declarationsOf = (
  contributes: Contributes,
): readonly [ContributionKind, readonly { id: string; when?: ContributionWhen }[]][] =>
  CONTRIBUTION_KINDS.map((kind) => [kind, contributes[kind] ?? []]);

/**
 * Declares a manifest, strictly [herdr] for what types can't say: throws PluginLoadError
 * invalid_manifest (an id's format, an empty when.attributeTypes) or duplicate_id (a local id twice
 * within a kind). Checks that need z.toJSONSchema run in the server registry, keeping this cheap in
 * the browser. Returns it shallowly frozen (never its zod schemas).
 */
export const definePluginManifest = <
  const S extends z.ZodObject = z.ZodObject<Record<never, never>>,
  const C extends Contributes = Record<never, never>,
  const K extends Secrets = Record<never, never>,
>(
  manifest: ManifestInput<S, C, K>,
): PluginManifest<S, C, K> => {
  const fail = (code: "duplicate_id" | "invalid_manifest", detail: string): never => {
    throw new PluginLoadError(code, manifest.id, detail);
  };
  if (!pluginIdSchema.safeParse(manifest.id).success) {
    fail("invalid_manifest", "its id must be kebab-case, at most 60 characters");
  }
  const contributes = manifest.contributes ?? {};
  for (const [kind, declarations] of declarationsOf(contributes)) {
    const seen = new Set<string>();
    for (const { id, when } of declarations) {
      if (!localIdSchema.safeParse(id).success) {
        fail("invalid_manifest", `${kind} id "${id}" must be lowercase kebab or snake case`);
      }
      if (seen.has(id)) {
        fail("duplicate_id", `${kind} declares "${id}" twice`);
      }
      seen.add(id);
      if (when?.attributeTypes?.length === 0) {
        fail("invalid_manifest", `${kind} "${id}" has an empty when.attributeTypes`);
      }
    }
    Object.freeze(declarations);
  }
  // SAFETY: an omitted part takes its type parameter's default (no settings, no contributions, no
  // secrets), which is exactly what fills it here; the parts given are passed through as typed.
  return Object.freeze({
    ...manifest,
    contributes: Object.freeze(contributes),
    secrets: Object.freeze(manifest.secrets ?? {}),
    settings: manifest.settings ?? z.object({}),
  }) as PluginManifest<S, C, K>;
};

/**
 * The declarations of one kind, as a union; never when the manifest declares none (the key is
 * required here: an absent optional key would infer an empty element type, not none).
 */
type Declared<M, Kind extends ContributionKind> = M extends { contributes: infer C }
  ? C extends { readonly [P in Kind]: readonly (infer E)[] }
    ? E
    : never
  : never;

/** The local ids a manifest declares of one kind (never when it declares none). */
export type LocalIdsOf<M, Kind extends ContributionKind> = [Declared<M, Kind>] extends [never]
  ? never
  : Declared<M, Kind> extends { id: infer I extends string }
    ? I
    : never;

/** The full ids a manifest's contributions of one kind get (contributionId, O4). */
export type FullIdOf<M extends PluginManifest, Kind extends ContributionKind> = M extends {
  tier: "core";
}
  ? Kind extends TypeKind
    ? LocalIdsOf<M, Kind>
    : `${M["id"]}/${LocalIdsOf<M, Kind>}`
  : `${M["id"]}/${LocalIdsOf<M, Kind>}`;

export type ContributionOf<M, Kind extends ContributionKind, I extends string> = Extract<
  Declared<M, Kind>,
  { id: I }
>;

export type OptionsSchemaOf<E> = E extends { options: infer O extends z.ZodObject }
  ? O
  : z.ZodObject<Record<never, never>>;

export type OptionsOf<E> = z.output<OptionsSchemaOf<E>>;

export type ConnectableKindIdsOf<M> = Extract<
  Declared<M, "dataSourceKinds">,
  { connect: object }
>["id"];

export type SettingsOf<M extends PluginManifest> = z.output<M["settings"]>;
