import { definePluginApp } from "@repo/plugin-sdk/app";

import { ConnectionDetails } from "./connection-details.tsx";
import { ConnectionForm } from "./connection-form.tsx";
import { manifest } from "./manifest.ts";
import { summarize } from "./summarize.ts";

export default definePluginApp(manifest, {
  dataSourceTypes: {
    postgres: { DataSourceDetails: ConnectionDetails, DataSourceForm: ConnectionForm, summarize },
  },
});
