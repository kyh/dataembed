import "./test-env.ts";

import { setEnv } from "./env.ts";

setEnv({ AUTH_TRUSTED_PROXIES: "10.0.0.0/8" });
