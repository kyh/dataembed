import { definePluginApp } from "@repo/plugin-sdk/app";

import { ActivityPanel } from "./activity-panel";
import { FieldsOptionsForm } from "./fields-options-form";
import { FieldsPanel } from "./fields-panel";
import { manifest } from "./manifest";
import { RelatedPanel } from "./related-panel";

/** Core UI binds eagerly: the record page's sections render with the page (O38). */
export default definePluginApp(manifest, {
  panels: {
    activity: { Component: ActivityPanel },
    fields: { Component: FieldsPanel, OptionsForm: FieldsOptionsForm },
    related: { Component: RelatedPanel },
  },
});
