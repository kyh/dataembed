import type { Graph } from "schema-dts";

import { serializeJsonLd } from "./structured-data.ts";

export const JsonLd = ({ node }: { node: Graph }) => (
  <script type="application/ld+json">{serializeJsonLd(node)}</script>
);
