import { definePluginApp } from "@repo/plugin-sdk/app";

import { ChartView } from "./chart-view.tsx";
import { DocumentsView } from "./documents-view.tsx";
import { manifest } from "./manifest.ts";
import { MapView } from "./map-view.tsx";
import { QueueView } from "./queue-view.tsx";
import { TableView } from "./table-view.tsx";
import { TimelineView } from "./timeline-view.tsx";

export default definePluginApp(manifest, {
  viewTypes: {
    chart: { Component: ChartView },
    documents: { Component: DocumentsView },
    map: { Component: MapView },
    queue: { Component: QueueView },
    table: { Component: TableView },
    timeline: { Component: TimelineView },
  },
});
