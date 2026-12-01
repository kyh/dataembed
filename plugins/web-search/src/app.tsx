import { definePluginApp } from "@repo/plugin-sdk/app";

import { FindRecordsForm } from "./app/find-records-form.tsx";
import { manifest } from "./manifest.ts";

export default definePluginApp(manifest, {
  actionForms: { "find-records": FindRecordsForm },
});
