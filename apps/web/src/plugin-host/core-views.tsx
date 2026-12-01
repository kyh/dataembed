import { manifest } from "@repo/bundled-plugins/core-views";
import { definePluginApp } from "@repo/plugin-sdk/app";

import { ChartView } from "#/components/charts/chart-view.tsx";
import { DocumentsView } from "#/components/records/documents-view.tsx";
import { TableView } from "#/components/records/table-view.tsx";

export const coreViewsApp = definePluginApp(manifest, {
  viewTypes: {
    chart: { Component: ChartView },
    documents: { Component: DocumentsView },
    table: { Component: TableView },
  },
});
