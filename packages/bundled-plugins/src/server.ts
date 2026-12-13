import aiFillServer from "@repo/plugin-ai-fill/server";
import salesSampleServer from "@repo/plugin-sales-sample/server";
import webSearchServer from "@repo/plugin-web-search/server";

import { BUNDLED_MANIFESTS } from "./manifests.ts";

const servers = [aiFillServer, salesSampleServer, webSearchServer];

export const BUNDLED_SERVERS = Object.fromEntries(
  BUNDLED_MANIFESTS.map((manifest) => [
    manifest.id,
    servers.find((server) => server.manifest === manifest) ?? null,
  ]),
);
