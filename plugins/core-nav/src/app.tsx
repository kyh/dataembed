import {
  pagesPath,
  schemaHref,
  settingsRootHref,
  sqlHref,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";
import { definePluginApp } from "@repo/plugin-sdk/app";

import { HomeLink } from "./home-link.tsx";
import { manifest } from "./manifest.ts";
import { ObjectsOptionsForm } from "./objects-options-form.tsx";
import { ObjectsSection } from "./objects-section.tsx";
import { PagesSection } from "./pages-section.tsx";
import { QueryLink } from "./query-link.tsx";
import { SettingsLink } from "./settings-link.tsx";

const isAtOrBelow = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

/** The rail's Home and the sidebars, rendered with the shell (core UI binds eagerly). */
export default definePluginApp(manifest, {
  panels: {
    home: { Component: HomeLink },
    objects: {
      Component: ObjectsSection,
      OptionsForm: ObjectsOptionsForm,
      opensAt: ({ pathname, slug }) => isAtOrBelow(pathname, workspacePath(slug, "/objects")),
    },
    pages: {
      Component: PagesSection,
      opensAt: ({ pathname, slug }) => isAtOrBelow(pathname, pagesPath(slug)),
    },
    query: {
      Component: QueryLink,
      opensAt: ({ pathname, slug }) =>
        isAtOrBelow(pathname, sqlHref(slug)) || isAtOrBelow(pathname, schemaHref(slug)),
    },
    settings: {
      Component: SettingsLink,
      opensAt: ({ pathname, slug }) => isAtOrBelow(pathname, settingsRootHref(slug)),
    },
  },
});
