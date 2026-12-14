import type { PluginIdentity } from "@repo/contract/plugin/manifest-schema";
import type { PluginCategory } from "@repo/contract/plugin/plugin-schema";
import type { ContributionKind, PluginTier } from "@repo/contract/plugin/type-id";
import { CONTRIBUTION_KINDS, localIdSchema, pluginIdSchema } from "@repo/contract/plugin/type-id";
import type { ContributionWhen } from "@repo/contract/plugin/when";
import { z } from "zod";

import type { ContributionBase } from "./contributions/base.ts";
import type { DataSourceTypeContribution } from "./contributions/data-source-types.ts";
import type { PanelContribution } from "./contributions/panels.ts";
import type { SampleContribution } from "./contributions/samples.ts";
import { PluginLoadError } from "./errors.ts";

export interface ViewTypeContribution<
  O extends z.ZodObject = z.ZodObject<Record<string, z.ZodType>>,
> extends ContributionBase {
  /** Must convert to JSON Schema; unlike panel options it may require fields (a board's groupBy). */
  options: O;
  /** Offered only where it holds (UI only; writes check the options schema). */
  when?: ContributionWhen;
}

/** What a plugin adds, by kind; each kind's local ids are unique within the plugin. */
export interface Contributes {
  dataSourceTypes?: readonly DataSourceTypeContribution[];
  panels?: readonly PanelContribution[];
  samples?: readonly SampleContribution[];
  viewTypes?: readonly ViewTypeContribution[];
}

export interface PluginManifest<
  S extends z.ZodObject = z.ZodObject<Record<string, z.ZodType>>,
  C extends Contributes = Contributes,
> extends PluginIdentity {
  category: PluginCategory;
  /** Declared as data so the server and agents resolve contributions without running UI code. */
  contributes: C;
  /** Reports needs_configuration while the deployment's agent isn't available. */
  requiresAi?: boolean;
  /** Workspace settings: every key defaulted or optional; `.meta({ title, description, examples })`. */
  settings: S;
  /** core: always on, listed as a core plugin; default: on until an admin turns it off. */
  tier: PluginTier;
}

type ManifestInput<S extends z.ZodObject, C extends Contributes> = Omit<
  PluginManifest<S, C>,
  "contributes" | "settings"
> & {
  contributes?: C;
  settings?: S;
};

const declarationsOf: (
  contributes: Contributes,
) => readonly [ContributionKind, readonly { id: string; when?: ContributionWhen }[]][] = (
  contributes: Contributes,
) => CONTRIBUTION_KINDS.map((kind) => [kind, contributes[kind] ?? []]);

/**
 * Checks only what types can't (id formats, empty `when` lists, duplicate ids) and freezes it
 * shallowly. Checks that need z.toJSONSchema run in the server registry, keeping the browser's cheap.
 */
export const definePluginManifest = <
  const S extends z.ZodObject = z.ZodObject<Record<string, never>>,
  const C extends Contributes = Record<string, never>,
>(
  manifest: ManifestInput<S, C>,
) => {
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

      if (when?.fieldTypes?.length === 0 || when?.objects?.length === 0) {
        fail("invalid_manifest", `${kind} "${id}" has an empty when condition`);
      }
    }

    Object.freeze(declarations);
  }

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion -- an omitted part takes its type parameter's default (no settings, no contributions), which is exactly what fills it here; the parts given pass through as typed
  return Object.freeze({
    ...manifest,
    contributes: Object.freeze(contributes),
    settings: manifest.settings ?? z.object({}),
  }) as PluginManifest<S, C>;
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
  : z.ZodObject<Record<string, never>>;

export type OptionsOf<E> = z.output<OptionsSchemaOf<E>>;

export type SettingsOf<M extends PluginManifest> = z.output<M["settings"]>;
