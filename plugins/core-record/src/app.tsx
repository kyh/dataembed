import { definePluginApp } from "@repo/plugin-sdk/app";

import { ActivityPanel } from "./activity-panel.tsx";
import { FieldsOptionsForm } from "./fields-options-form.tsx";
import { FieldsPanel } from "./fields-panel.tsx";
import { manifest } from "./manifest.ts";
import { RelatedPanel } from "./related-panel.tsx";

/** Core UI binds eagerly: the record page's sections render with the page. */
export default definePluginApp(manifest, {
  panels: {
    activity: { Component: ActivityPanel },
    fields: { Component: FieldsPanel, OptionsForm: FieldsOptionsForm },
    related: { Component: RelatedPanel },
  },
});
