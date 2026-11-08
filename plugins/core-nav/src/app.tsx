import { definePluginApp } from "@repo/plugin-sdk/app";

import { HomeLink } from "./home-link";
import { manifest } from "./manifest";
import { ObjectsOptionsForm } from "./objects-options-form";
import { ObjectsSection } from "./objects-section";
import { QueryLink } from "./query-link";
import { SettingsSection } from "./settings-section";

/** The sidebar's sections, rendered with the shell (core UI binds eagerly). */
export default definePluginApp(manifest, {
  panels: {
    home: { Component: HomeLink },
    objects: { Component: ObjectsSection, OptionsForm: ObjectsOptionsForm },
    query: { Component: QueryLink },
    settings: { Component: SettingsSection },
  },
});
