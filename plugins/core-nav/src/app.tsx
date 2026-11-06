import { definePluginApp } from "@repo/plugin-sdk/app";

import { HomeLink } from "./home-link";
import { manifest } from "./manifest";
import { ObjectsOptionsForm } from "./objects-options-form";
import { ObjectsSection } from "./objects-section";
import { SettingsSection } from "./settings-section";

/** The sidebar's sections, rendered with the shell (core UI binds eagerly, O38). */
export default definePluginApp(manifest, {
  panels: {
    home: { Component: HomeLink },
    objects: { Component: ObjectsSection, OptionsForm: ObjectsOptionsForm },
    settings: { Component: SettingsSection },
  },
});
