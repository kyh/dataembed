/**
 * Where a workspace's pages live in the app: every one sits below the workspace's slug
 * (`/<workspace slug>/objects/companies`), so a link names the workspace it opens, and the URL is
 * what the server resolves the workspace from (a page's `[workspace]` segment, or the
 * `WORKSPACE_HEADER` the browser sends with its calls). Paths; prefix the app's origin for a link
 * that leaves the app. Client-safe.
 */

import type { IconName } from "../icon";

/**
 * The pattern of a workspace's slug (`acme-k3x9q0`), as its source: the name's ASCII slug (or
 * `workspace`), a hyphen, then six random base-36 characters (`workspaceSlug` in
 * `@repo/service`). The proxy's matcher repeats it as a literal.
 */
export const WORKSPACE_SLUG_SOURCE = "[a-z0-9]+(?:-[a-z0-9]+)*-[a-z0-9]{6}";

const WORKSPACE_SLUG_PATTERN = new RegExp(`^${WORKSPACE_SLUG_SOURCE}$`, "u");

/**
 * Whether a path segment has a workspace slug's shape. Every slug ends in a hyphen and six
 * characters, which none of the app's top-level pages does (`app-segments.test.ts` in the web
 * app), so `/<slug>` never names one of them.
 */
export const isWorkspaceSlug = (segment: string) => WORKSPACE_SLUG_PATTERN.test(segment);

/** Where a signed-in person enters the app: it opens the workspace they used last. */
export const APP_ENTRY_PATH = "/workspaces";

/** Where a person without a workspace makes one. */
export const NEW_WORKSPACE_PATH = "/workspaces/new";

/** A workspace's home page, or the page at `path` below it (`/settings/members`). */
export const workspacePath = (workspace: string, path: `/${string}` | "" = ""): `/${string}` =>
  `/${workspace}${path}`;

/** An object's records (its grid) in a workspace. */
export const objectHref = (workspace: string, objectSlug: string): `/${string}` =>
  workspacePath(workspace, `/objects/${objectSlug}`);

/**
 * One section of the workspace's settings (`members`, `objects/companies`). Nothing links to the
 * bare `/<slug>/settings`: `next.config.ts` redirects it to General (`workspace`).
 */
export const settingsHref = (workspace: string, section: string): `/${string}` =>
  workspacePath(workspace, `/settings/${section}`);

/** One settings page: its icon, its name, and its `section` of `settingsHref`. */
export interface SettingsSectionLink {
  icon: IconName;
  label: string;
  section: string;
}

/**
 * The settings pages, in order, as the settings tabs, the sidebar and the command menu list them:
 * each at `settingsHref(workspace, section)`.
 */
export const SETTINGS_SECTIONS: readonly SettingsSectionLink[] = [
  { icon: "settings", label: "General", section: "workspace" },
  { icon: "users", label: "Members", section: "members" },
  { icon: "database", label: "Data sources", section: "data-sources" },
  { icon: "layers", label: "Objects", section: "objects" },
  { icon: "plug", label: "Plugins", section: "plugins" },
  { icon: "bot", label: "AI & agents", section: "ai" },
];

/** The workspace a path of the app is in: its first segment, when that is a slug; else null. */
export const workspaceOfPath = (pathname: string): string | null => {
  const [, first = ""] = pathname.split("/", 2);
  return isWorkspaceSlug(first) ? first : null;
};
