/**
 * The table view's app binding (O12): it lives with the host because the table is also every view
 * type's `Original`. Bound eagerly (O38): the table is the default view and renders with the page.
 */
import { manifest } from "@repo/bundled-plugins/core/core-views";
import { definePluginApp } from "@repo/plugin-sdk/app";
import { TableView } from "@/components/records/table-view";

export const coreViewsApp = definePluginApp(manifest, {
  viewTypes: { table: { Component: TableView } },
});
