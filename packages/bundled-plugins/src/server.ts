import aiFillServer from "@repo/plugin-ai-fill/server";
import salesSampleServer from "@repo/plugin-sales-sample/server";
import webSearchServer from "@repo/plugin-web-search/server";

import { bindingsOf } from "./manifests.ts";

export const BUNDLED_SERVERS = bindingsOf([aiFillServer, salesSampleServer, webSearchServer]);
