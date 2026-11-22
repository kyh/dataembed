import { definePluginApp } from "@repo/plugin-sdk/app";

import { ConnectionDetails } from "./connection-details";
import { ConnectionForm } from "./connection-form";
import { manifest } from "./manifest";
import { summarize } from "./summarize";

export default definePluginApp(manifest, {
  dataSourceTypes: {
    postgres: { DataSourceDetails: ConnectionDetails, DataSourceForm: ConnectionForm, summarize },
  },
});
