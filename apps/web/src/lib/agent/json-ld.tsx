import type { Graph } from "schema-dts";

import { serializeJsonLd } from "./structured-data";

export const JsonLd = ({ node }: { node: Graph }) => (
  // oxlint-disable-next-line react/no-danger -- the only way to emit a JSON-LD script body; serializeJsonLd escapes `<`, so no value can close the tag early
  <script dangerouslySetInnerHTML={{ __html: serializeJsonLd(node) }} type="application/ld+json" />
);
