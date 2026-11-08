/**
 * The table and chart views' app bindings: they live with the host because the table is also
 * every view type's `Original`, and a chart is the host's `AggregateChart`. Bound eagerly: the
 * table is the default view and renders with the page; the chart loads its library on first use.
 */
import { manifest } from "@repo/bundled-plugins/core/core-views";
import { definePluginApp } from "@repo/plugin-sdk/app";
import { ChartView } from "@/components/charts/chart-view";
import { TableView } from "@/components/records/table-view";

export const coreViewsApp = definePluginApp(manifest, {
  viewTypes: { chart: { Component: ChartView }, table: { Component: TableView } },
});
