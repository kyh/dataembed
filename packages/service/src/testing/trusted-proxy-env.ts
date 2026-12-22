import "./test-env.ts";

import { setTestEnv } from "./env.ts";

setTestEnv({ AUTH_TRUSTED_PROXIES: "10.0.0.0/8" });
