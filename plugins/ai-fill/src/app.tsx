import { definePluginApp } from "@repo/plugin-sdk/app";

import { FillForm } from "./app/fill-form.tsx";
import { manifest } from "./manifest.ts";

export default definePluginApp(manifest, {
  actionForms: { "fill-column": FillForm, "fill-records": FillForm },
});
