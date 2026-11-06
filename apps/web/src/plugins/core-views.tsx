/**
 * The table view's app binding (O12): it lives with the host because the table is also every view
 * type's `Original`. Its manifest declares nothing yet, so its exhaustive binding is empty.
 */
import { manifest } from "@repo/bundled-plugins/core/core-views";
import { definePluginApp } from "@repo/plugin-sdk/app";

export const coreViewsApp = definePluginApp(manifest, {});
