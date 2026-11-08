import { definePluginApp } from "@repo/plugin-sdk/app";

import { FillForm } from "./app/fill-form";
import { manifest } from "./manifest";

export default definePluginApp(manifest, {
  actionForms: { "fill-column": FillForm, "fill-records": FillForm },
});
