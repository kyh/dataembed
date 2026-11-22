import { manifest } from "@repo/bundled-plugins/core/core-views";
import { definePluginApp } from "@repo/plugin-sdk/app";
import { ChartView } from "@/components/charts/chart-view";
import { DocumentsView } from "@/components/records/documents-view";
import { TableView } from "@/components/records/table-view";

export const coreViewsApp = definePluginApp(manifest, {
  viewTypes: {
    chart: { Component: ChartView },
    documents: { Component: DocumentsView },
    table: { Component: TableView },
  },
});
