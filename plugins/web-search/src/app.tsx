import { definePluginApp } from "@repo/plugin-sdk/app";

import { FindRecordsForm } from "./app/find-records-form";
import { manifest } from "./manifest";

export default definePluginApp(manifest, {
  actionForms: { "find-records": FindRecordsForm },
});
