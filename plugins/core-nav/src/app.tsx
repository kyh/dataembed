import {
  schemaHref,
  settingsRootHref,
  sqlHref,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";
import { definePluginApp } from "@repo/plugin-sdk/app";

import { HomeLink } from "./home-link";
import { manifest } from "./manifest";
import { ObjectsOptionsForm } from "./objects-options-form";
import { ObjectsSection } from "./objects-section";
import { QueryLink } from "./query-link";
import { SettingsLink } from "./settings-link";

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
