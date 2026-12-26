import { z } from "zod";

import type { IconName } from "../icon.ts";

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

/** The one workspace that opens with no account, read-only (`demo/public-demo.ts` in the service). */
export const PUBLIC_DEMO_SLUG = "demo-public";

export const APP_ENTRY_PATH = "/workspaces";

export const NEW_WORKSPACE_PATH = "/workspaces/new";

export const invitationPath = (invitationId: string) =>
  `/invite/${encodeURIComponent(invitationId)}` satisfies `/${string}`;

export const invitationLink = (origin: string, invitationId: string) =>
  `${origin}${invitationPath(invitationId)}`;

export const workspacePath = (workspace: string, path: `/${string}` | "" = "") =>
  `/${workspace}${path}` satisfies `/${string}`;

export const objectHref = (workspace: string, objectSlug: string) =>
  workspacePath(workspace, `/objects/${objectSlug}`);

/** The id is escaped: a composite key's id is JSON. */
export const recordHref = (workspace: string, objectSlug: string, recordId: string) =>
  `${objectHref(workspace, objectSlug)}/${encodeURIComponent(recordId)}` satisfies `/${string}`;

/** The object's page shows the view its URL names, else its first. */
export const VIEW_PARAM = "view";

export const viewHref = (workspace: string, objectSlug: string, viewId: string) =>
  `${objectHref(workspace, objectSlug)}?${VIEW_PARAM}=${encodeURIComponent(viewId)}` satisfies `/${string}`;

/** An object's page ticks these records (a JSON array of ids) once its view loads them: the copilot's screen_show. */
export const SCREEN_SELECT_PARAM = "select";

/** An object's page shows its view with this filter (JSON), unsaved until the person keeps it: the copilot's screen_show. */
export const SCREEN_FILTER_PARAM = "filter";

/** A workspace plugin's page, its params in the query. */
export const pageHref = (
  workspace: string,
  pluginId: string,
  pageId: string,
  params: Readonly<Record<string, string>> = {},
) => {
  const query = new URLSearchParams(params).toString();

  const path = workspacePath(
    workspace,
    `/pages/${encodeURIComponent(pluginId)}/${encodeURIComponent(pageId)}`,
  );

  return (query === "" ? path : `${path}?${query}`) satisfies `/${string}`;
};

/** Where a visitor to the public demo starts: its template's own page. */
export const PUBLIC_DEMO_PATH = pageHref(PUBLIC_DEMO_SLUG, "ws-city-requests", "response");

export const pagesPath = (workspace: string) => workspacePath(workspace, "/pages");

export const sqlHref = (workspace: string) => workspacePath(workspace, "/sql");

export const SAVED_QUERY_PARAM = "saved";

/** The SQL console, opening a saved query in a tab (or going to the tab that has it). */
export const savedQueryHref = (workspace: string, queryId: string) =>
  `${sqlHref(workspace)}?${new URLSearchParams({ [SAVED_QUERY_PARAM]: queryId }).toString()}` satisfies `/${string}`;

/** The schema diagram: every object, its fields and keys, and the references between them. */
export const schemaHref = (workspace: string) => workspacePath(workspace, "/schema");

/** The settings pages, in order: the workspace's, then the person's own (`you`). */
export const SETTINGS_SECTIONS = [
  { group: "workspace", icon: "building-2", label: "General", section: "general" },
  { group: "workspace", icon: "palette", label: "Appearance", section: "appearance" },
  { group: "workspace", icon: "users", label: "Members", section: "members" },
  { group: "workspace", icon: "database", label: "Data sources", section: "data-sources" },
  { group: "workspace", icon: "table", label: "Objects", section: "objects" },
  { group: "workspace", icon: "plug", label: "Plugins", section: "plugins" },
  { group: "workspace", icon: "bot", label: "AI & agents", section: "ai" },
  { group: "workspace", icon: "link", label: "Public links", section: "links" },
  { group: "you", icon: "user", label: "Account", section: "account" },
] as const satisfies readonly {
  group: "workspace" | "you";
  icon: IconName;
  label: string;
  section: string;
}[];

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["section"];

export interface SettingsSectionLink {
  icon: IconName;
  label: string;
  section: SettingsSectionId;
}

/** Every settings page sits below it; `next.config.ts` redirects it to General. */
export const settingsRootHref = (workspace: string) => workspacePath(workspace, "/settings");

export const settingsHref = (workspace: string, section: SettingsSectionId) =>
  `${settingsRootHref(workspace)}/${section}` satisfies `/${string}`;

/** The panels of Settings → AI & agents a link opens. */
export const AI_PANEL_IDS = { approvals: "approvals", automations: "automations" } as const;

/** Where an owner or admin decides what agents asked for. */
export const approvalsHref = (workspace: string) =>
  `${settingsHref(workspace, "ai")}#${AI_PANEL_IDS.approvals}` satisfies `/${string}`;

const settingsPageHref = (workspace: string, section: SettingsSectionId, id: string) =>
  `${settingsHref(workspace, section)}/${encodeURIComponent(id)}` satisfies `/${string}`;

export const dataSourceSettingsHref = (workspace: string, dataSourceId: string) =>
  settingsPageHref(workspace, "data-sources", dataSourceId);

export const objectSettingsHref = (workspace: string, objectSlug: string) =>
  settingsPageHref(workspace, "objects", objectSlug);

/** An object's settings page shows the tab its URL names (structure, code), else its settings. */
export const OBJECT_TAB_PARAM = "tab";

export const pluginSettingsHref = (workspace: string, pluginId: string) =>
  settingsPageHref(workspace, "plugins", pluginId);

/** The catalog a workspace plugin's spec is built from, each node drawn from its example. */
export const pluginComponentsHref = (workspace: string) =>
  `${settingsHref(workspace, "plugins")}/components` satisfies `/${string}`;

export const workspaceOfPath = (pathname: string) => {
  const [, first = ""] = pathname.split("/", 2);

  return isWorkspaceSlug(first) ? first : null;
};

const SAME_ORIGIN = "http://localhost";

const isRootRelative = (path: string) => /^\/(?![/\\])/u.test(path);

/**
 * For untrusted paths (a `?next=`, a link a model wrote). The normalized result is checked again:
 * dot segments can collapse a same-origin input into a protocol-relative one (`/.//evil.com`).
 */
export const sameOriginPath = (path: string) => {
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
