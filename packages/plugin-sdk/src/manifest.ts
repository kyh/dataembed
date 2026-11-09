import { z } from "zod";

import type { PluginIdentity } from "@repo/contract/plugin/manifest-schema";
import type { PluginCategory } from "@repo/contract/plugin/plugin-schema";
import type { ContributionKind, PluginTier } from "@repo/contract/plugin/type-id";
import { CONTRIBUTION_KINDS, localIdSchema, pluginIdSchema } from "@repo/contract/plugin/type-id";
import type { ContributionWhen } from "@repo/contract/plugin/when";

import type { ConnectionFormContribution } from "./contributions/connection-forms";
import type { FieldTypeContribution } from "./contributions/field-types";
import type { PanelContribution } from "./contributions/panels";
import type { SampleContribution } from "./contributions/samples";
import type { ViewTypeContribution } from "./contributions/view-types";
import { PluginLoadError } from "./errors";

export interface SecretDescriptor {
  description?: string;
  /** Read when the workspace stores no value, so a self-hoster sets a key once for every workspace. */
  env?: string;
  label: string;
}

/** What a plugin adds, by kind; each kind's local ids are unique within the plugin. */
export interface Contributes {
  connectionForms?: readonly ConnectionFormContribution[];
  fieldTypes?: readonly FieldTypeContribution[];
  panels?: readonly PanelContribution[];
  samples?: readonly SampleContribution[];
  viewTypes?: readonly ViewTypeContribution[];
}

type Secrets = Readonly<Record<string, SecretDescriptor>>;

export interface PluginManifest<
  S extends z.ZodObject = z.ZodObject,
  C extends Contributes = Contributes,
  K extends Secrets = Secrets,
> extends PluginIdentity {
  category: PluginCategory;
  /** Declared as data so the server and agents resolve contributions without running UI code. */
  contributes: C;
  /** Reports needs_configuration while the deployment's agent isn't available. */
  requiresAi?: boolean;
  /** Needs at least one of these secrets (stored or env fallback); names only declared ones (typed). */
  requiresAnySecret?: readonly string[];
  secrets: K;
  /** Workspace settings: every key defaulted or optional; `.meta({ title, description, examples })`. */
  settings: S;
  /** core: always on, listed as built in; default: on until an admin turns it off. */
  tier: PluginTier;
}

/** Only here is `requiresAnySecret` typed by `K`, so every manifest is still a `PluginManifest`. */
type ManifestInput<S extends z.ZodObject, C extends Contributes, K extends Secrets> = Omit<
  PluginManifest<S, C, K>,
  "contributes" | "requiresAnySecret" | "secrets" | "settings"
> & {
  contributes?: C;
  requiresAnySecret?: readonly (keyof K & string)[];
  secrets?: K;
  settings?: S;
};

const declarationsOf = (
  contributes: Contributes,
): readonly [ContributionKind, readonly { id: string; when?: ContributionWhen }[]][] =>
  CONTRIBUTION_KINDS.map((kind) => [kind, contributes[kind] ?? []]);

/**
 * Checks only what types can't (id formats, empty `when` lists, duplicate ids) and freezes it
 * shallowly. Checks that need z.toJSONSchema run in the server registry, keeping the browser's cheap.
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
      if (when?.attributeTypes?.length === 0 || when?.objects?.length === 0) {
        fail("invalid_manifest", `${kind} "${id}" has an empty when condition`);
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

/** The key is required here: an absent optional key would infer an empty element type, not never. */
type Declared<M, Kind extends ContributionKind> = M extends { contributes: infer C }
  ? C extends { readonly [P in Kind]: readonly (infer E)[] }
    ? E
    : never
  : never;

export type LocalIdsOf<M, Kind extends ContributionKind> = [Declared<M, Kind>] extends [never]
  ? never
  : Declared<M, Kind> extends { id: infer I extends string }
    ? I
    : never;

export type ContributionOf<M, Kind extends ContributionKind, I extends string> = Extract<
  Declared<M, Kind>,
  { id: I }
>;

export type OptionsSchemaOf<E> = E extends { options: infer O extends z.ZodObject }
  ? O
  : z.ZodObject<Record<never, never>>;

export type OptionsOf<E> = z.output<OptionsSchemaOf<E>>;

export type SettingsOf<M extends PluginManifest> = z.output<M["settings"]>;
