import { z } from "zod";

import type { IconName } from "../icon";

/** The proxy's matcher repeats it as a literal. */
export const WORKSPACE_SLUG_SOURCE = "[a-z0-9]+(?:-[a-z0-9]+)*-[a-z0-9]{6}";

const WORKSPACE_SLUG_PATTERN = new RegExp(`^${WORKSPACE_SLUG_SOURCE}$`, "u");

/**
 * No top-level page of the app ends in a hyphen and six characters (`app-segments.test.ts` in
 * the web app), so `/<slug>` never names one of them.
 */
export const isWorkspaceSlug = (segment: string) => WORKSPACE_SLUG_PATTERN.test(segment);

export const workspaceSlugSchema = z
  .string()
  .regex(WORKSPACE_SLUG_PATTERN)
  .describe(
    "The workspace the call acts in, by its slug (acme-k3x9q0): the first segment of its pages' URLs. An API key names its own.",
  );

export const APP_ENTRY_PATH = "/workspaces";

export const NEW_WORKSPACE_PATH = "/workspaces/new";

export const invitationPath = (invitationId: string): `/${string}` =>
  `/invite/${encodeURIComponent(invitationId)}`;

export const invitationLink = (origin: string, invitationId: string) =>
  `${origin}${invitationPath(invitationId)}`;

export const workspacePath = (workspace: string, path: `/${string}` | "" = ""): `/${string}` =>
  `/${workspace}${path}`;

export const objectHref = (workspace: string, objectSlug: string): `/${string}` =>
  workspacePath(workspace, `/objects/${objectSlug}`);

/** The id is escaped: a composite key's id is JSON. */
export const recordHref = (workspace: string, objectSlug: string, recordId: string): `/${string}` =>
  `${objectHref(workspace, objectSlug)}/${encodeURIComponent(recordId)}`;

/** The object's page shows the view its URL names, else its first. */
export const VIEW_PARAM = "view";

export const viewHref = (workspace: string, objectSlug: string, viewId: string): `/${string}` =>
  `${objectHref(workspace, objectSlug)}?${VIEW_PARAM}=${encodeURIComponent(viewId)}`;

export const sqlHref = (workspace: string): `/${string}` => workspacePath(workspace, "/sql");

export const SETTINGS_SECTIONS = [
  { icon: "settings", label: "General", section: "workspace" },
  { icon: "users", label: "Members", section: "members" },
  { icon: "database", label: "Data sources", section: "data-sources" },
  { icon: "layers", label: "Objects", section: "objects" },
  { icon: "plug", label: "Plugins", section: "plugins" },
  { icon: "bot", label: "AI & agents", section: "ai" },
] as const satisfies readonly { icon: IconName; label: string; section: string }[];

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["section"];

export interface SettingsSectionLink {
  icon: IconName;
  label: string;
  section: SettingsSectionId;
}

/** Every settings page sits below it; `next.config.ts` redirects it to General. */
export const settingsRootHref = (workspace: string): `/${string}` =>
  workspacePath(workspace, "/settings");

export const settingsHref = (workspace: string, section: SettingsSectionId): `/${string}` =>
  `${settingsRootHref(workspace)}/${section}`;

const settingsPageHref = (
  workspace: string,
  section: SettingsSectionId,
  id: string,
): `/${string}` => `${settingsHref(workspace, section)}/${encodeURIComponent(id)}`;

export const dataSourceSettingsHref = (workspace: string, dataSourceId: string) =>
  settingsPageHref(workspace, "data-sources", dataSourceId);

export const objectSettingsHref = (workspace: string, objectSlug: string) =>
  settingsPageHref(workspace, "objects", objectSlug);

export const pluginSettingsHref = (workspace: string, pluginId: string) =>
  settingsPageHref(workspace, "plugins", pluginId);

export const workspaceOfPath = (pathname: string): string | null => {
  const [, first = ""] = pathname.split("/", 2);
  return isWorkspaceSlug(first) ? first : null;
};

// Any dummy origin works: only whether a path stays on it matters.
const SAME_ORIGIN = "http://localhost";

/** A second slash or backslash after the first would read as "//host", another origin. */
const isRootRelative = (path: string): boolean => /^\/(?![/\\])/u.test(path);

/**
 * For untrusted paths (a `?next=`, a link a model wrote). The normalized result is checked again:
 * dot segments can collapse a same-origin input into a protocol-relative one (`/.//evil.com`).
 */
export const sameOriginPath = (path: string): string | null => {
  if (!isRootRelative(path)) {
    return null;
  }
  try {
    const url = new URL(path, SAME_ORIGIN);
    const result = `${url.pathname}${url.search}${url.hash}`;
    return url.origin === SAME_ORIGIN &&
      isRootRelative(result) &&
      new URL(result, SAME_ORIGIN).origin === SAME_ORIGIN
      ? result
      : null;
  } catch {
    return null;
  }
};
